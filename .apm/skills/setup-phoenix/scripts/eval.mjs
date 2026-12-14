#!/usr/bin/env node
// Evaluación: datasets (manuales o desde trazas), juez configurable y experimento en Langfuse.
import { randomBytes } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync, existsSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { langfuseConfig, readEnvText, readProjectEnv } from "./telemetry/env.mjs";
import { maskSecrets } from "./telemetry/mask.mjs";
import { postOtlp } from "./telemetry/otlp.mjs";

export class EvalLangfuseError extends Error {
  constructor(message, code = 1) {
    super(message);
    this.code = code;
  }
}

export const DATASETS_DIR = join(".langfuse", "datasets");
export const JUDGE_BASE_URL_KEY = "LANGFUSE_JUDGE_BASE_URL";
export const JUDGE_API_KEY_KEY = "LANGFUSE_JUDGE_API_KEY";
export const JUDGE_MODEL_KEY = "LANGFUSE_JUDGE_MODEL";
export const SCORES_PATH = "/api/public/scores";
// Langfuse v4 events_only usa v2 observations; se mantiene fallback legacy para v3.
export const TRACES_PATH = "/api/public/v2/observations";
export const LEGACY_TRACES_PATH = "/api/public/traces";
export const DATASETS_API = "/api/public/datasets";
export const DATASETS_V2_API = "/api/public/v2/datasets";
export const DATASET_ITEMS_API = "/api/public/dataset-items";

export const USAGE = [
  "Uso: eval.mjs <upsert-dataset|add-item|run> [opciones]",
  "  upsert-dataset  Crea o actualiza un dataset local y lo sincroniza con Langfuse si hay LANGFUSE_HOST y claves.",
  "  add-item        Añade un ítem (manual o desde una traza Langfuse) y lo sincroniza con Langfuse si procede.",
  "  run             Ejecuta el juez configurable sobre el dataset y registra el experimento.",
  "Opciones comunes: --root RUTA  --name NOMBRE  --no-langfuse-sync",
  "add-item: --input TEXTO  --expected TEXTO  --actual TEXTO  --trace-id ID  --id ID",
  "run: --experiment NOMBRE  --judge-base-url URL  --judge-api-key CLAVE  --model NOMBRE  --ollama-host URL  --no-langfuse-scores",
].join("\n");

function basicAuth(publicKey, secretKey) {
  return `Basic ${Buffer.from(`${publicKey}:${secretKey}`, "utf8").toString("base64")}`;
}

export function parseArgs(argv) {
  const [command, ...rest] = argv;
  const opts = {
    command,
    root: null,
    name: null,
    input: null,
    expected: null,
    actual: null,
    traceId: null,
    id: null,
    experiment: null,
    judgeBaseUrl: null,
    judgeApiKey: null,
    ollamaHost: null,
    model: null,
    noLangfuseScores: false,
    noLangfuseSync: false,
    description: null,
  };
  for (let i = 0; i < rest.length; i++) {
    const a = rest[i];
    const need = (flag) => {
      const value = rest[++i];
      if (value === undefined || value === "" || value.startsWith("--")) {
        throw new EvalLangfuseError(`${flag} necesita un valor.`, 2);
      }
      return value;
    };
    if (a === "--root") opts.root = need(a);
    else if (a === "--name") opts.name = need(a);
    else if (a === "--input") opts.input = need(a);
    else if (a === "--expected") opts.expected = need(a);
    else if (a === "--actual") opts.actual = need(a);
    else if (a === "--trace-id") opts.traceId = need(a);
    else if (a === "--id") opts.id = need(a);
    else if (a === "--experiment") opts.experiment = need(a);
    else if (a === "--judge-base-url") opts.judgeBaseUrl = need(a);
    else if (a === "--judge-api-key") opts.judgeApiKey = need(a);
    else if (a === "--ollama-host") opts.ollamaHost = need(a);
    else if (a === "--model") opts.model = need(a);
    else if (a === "--description") opts.description = need(a);
    else if (a === "--no-langfuse-scores") opts.noLangfuseScores = true;
    else if (a === "--no-langfuse-sync") opts.noLangfuseSync = true;
    else throw new EvalLangfuseError(`Argumento desconocido: ${a}\n${USAGE}`, 2);
  }
  return opts;
}

function envValue(file, key) {
  return String(file[key] ?? process.env[key] ?? "").trim();
}

export function judgeModel(cwd = process.cwd()) {
  return envValue(readProjectEnv(cwd), JUDGE_MODEL_KEY);
}

/**
 * Configuración del juez. No hay valores por defecto: la persona elige
 * proveedor (base URL), credencial opcional y modelo en el entorno.
 */
export function judgeConfig(cwd = process.cwd()) {
  const file = readProjectEnv(cwd);
  return {
    model: envValue(file, JUDGE_MODEL_KEY),
    baseUrl: envValue(file, JUDGE_BASE_URL_KEY),
    apiKey: envValue(file, JUDGE_API_KEY_KEY),
  };
}

export function ensureJudgeConfig({ model, baseUrl }) {
  if (!model) {
    throw new EvalLangfuseError(
      "Falta LANGFUSE_JUDGE_MODEL (o --model). Configura el modelo del juez; no hay valor por defecto.",
      2,
    );
  }
  if (!baseUrl) {
    throw new EvalLangfuseError(
      "Falta LANGFUSE_JUDGE_BASE_URL (o --judge-base-url). Indica el punto de acceso compatible con OpenAI del proveedor.",
      2,
    );
  }
  return { model, baseUrl: baseUrl.replace(/\/$/, "") };
}

export function datasetPath(root, name) {
  const safe = String(name).replace(/[^A-Za-z0-9._-]+/g, "-");
  return join(root, DATASETS_DIR, `${safe}.json`);
}

export function loadDataset(root, name) {
  const path = datasetPath(root, name);
  if (!existsSync(path)) return null;
  return JSON.parse(readFileSync(path, "utf8"));
}

export function saveDataset(root, dataset) {
  const path = datasetPath(root, dataset.name);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, `${JSON.stringify(dataset, null, 2)}\n`);
  return path;
}

export function upsertDatasetLocal({ root, name, description = null }) {
  if (!name) throw new EvalLangfuseError("Falta --name del dataset.", 2);
  const existing = loadDataset(root, name);
  const dataset = existing ?? {
    name,
    description: description ?? "",
    items: [],
    createdAt: new Date().toISOString(),
  };
  if (description != null) dataset.description = description;
  dataset.updatedAt = new Date().toISOString();
  const path = saveDataset(root, dataset);
  return { result: existing ? "updated" : "created", path, dataset };
}

export function addItemLocal({ root, name, input, expected, actual = null, id = null, source = "manual", traceId = null }) {
  if (!name) throw new EvalLangfuseError("Falta --name del dataset.", 2);
  if (input == null || input === "") throw new EvalLangfuseError("Falta --input (o --trace-id).", 2);
  let dataset = loadDataset(root, name);
  if (!dataset) {
    dataset = upsertDatasetLocal({ root, name }).dataset;
  }
  const item = {
    id: id || `item-${dataset.items.length + 1}`,
    input: String(input),
    expected: expected == null ? "" : String(expected),
    actual: actual == null ? null : String(actual),
    source,
    traceId: traceId || null,
    createdAt: new Date().toISOString(),
  };
  const idx = dataset.items.findIndex((x) => x.id === item.id);
  if (idx >= 0) dataset.items[idx] = { ...dataset.items[idx], ...item };
  else dataset.items.push(item);
  dataset.updatedAt = new Date().toISOString();
  const path = saveDataset(root, dataset);
  return { result: idx >= 0 ? "updated" : "added", path, item, dataset };
}

export async function langfuseRequest(
  path,
  { host, publicKey, secretKey, method = "GET", body = null, fetchImpl = globalThis.fetch, query } = {},
) {
  if (!host) throw new EvalLangfuseError("Falta LANGFUSE_HOST.", 1);
  if (!publicKey || !secretKey) {
    throw new EvalLangfuseError("Faltan LANGFUSE_PUBLIC_KEY o LANGFUSE_SECRET_KEY.", 1);
  }
  const base = host.replace(/\/$/, "");
  const url = new URL(`${base}${path.startsWith("/") ? path : `/${path}`}`);
  if (query) {
    for (const [k, v] of Object.entries(query)) {
      if (v == null || v === "") continue;
      url.searchParams.set(k, String(v));
    }
  }
  let res;
  try {
    res = await fetchImpl(url.toString(), {
      method,
      headers: {
        Authorization: basicAuth(publicKey, secretKey),
        Accept: "application/json",
        ...(body ? { "Content-Type": "application/json" } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
    });
  } catch (e) {
    throw new EvalLangfuseError(
      `Langfuse no responde en ${base}. Arranca setup-langfuse apply. (${e.message})`,
      1,
    );
  }
  const text = await res.text();
  let parsed = null;
  try {
    parsed = text ? JSON.parse(text) : null;
  } catch {
    parsed = text;
  }
  return { ok: res.ok, status: res.status, body: parsed, url: url.toString() };
}

export async function fetchTraceForItem(traceId, config, fetchImpl = globalThis.fetch) {
  const res = await langfuseRequest(TRACES_PATH, {
    ...config,
    fetchImpl,
    query: {
      traceId,
      fields: "core,basic,time,io,metadata,model,usage,metrics,trace_context",
      limit: 1000,
    },
  });
  let body = res.body;
  if (!res.ok || !body) {
    const legacy = await langfuseRequest(`${LEGACY_TRACES_PATH}/${encodeURIComponent(traceId)}`, { ...config, fetchImpl });
    if (legacy.ok && legacy.body) body = legacy.body;
    else if (!res.ok) throw new EvalLangfuseError(`No se pudo leer la traza ${traceId} (HTTP ${res.status}).`, 1);
  }
  const observations = Array.isArray(body?.data)
    ? body.data
    : Array.isArray(body)
      ? body
      : body && typeof body === "object"
        ? [body]
        : [];
  const root = observations.find((o) => o.isRootObservation) ?? observations[0] ?? {};
  const t = { ...root, observations };
  const input =
    typeof t.input === "string"
      ? t.input
      : t.input != null
        ? JSON.stringify(t.input)
        : typeof t.name === "string"
          ? t.name
          : JSON.stringify({ id: t.traceId ?? t.id, metadata: t.metadata ?? {} });
  const expected = typeof t.output === "string" ? t.output : t.output != null ? JSON.stringify(t.output) : "";
  return { input, expected, raw: t };
}

/**
 * Sincroniza el dataset local con Langfuse local. Sin LANGFUSE_HOST (o sin
 * claves) no hace nada y el dataset sigue sirviendo en local.
 * Contrato verificado contra el OpenAPI de Langfuse: POST
 * /api/public/v2/datasets y POST /api/public/dataset-items.
 */
export async function syncDatasetToLangfuse({ root, name, fetchImpl = globalThis.fetch }) {
  const dataset = loadDataset(root, name);
  if (!dataset) {
    throw new EvalLangfuseError(`No existe el dataset local ${name}. Usa upsert-dataset.`, 1);
  }
  const config = langfuseConfig(root);
  if (!config.enabled) {
    return { synced: false, reason: "LANGFUSE_HOST ausente", dataset: dataset.name, items: 0 };
  }
  if (!config.publicKey || !config.secretKey) {
    throw new EvalLangfuseError("Faltan LANGFUSE_PUBLIC_KEY o LANGFUSE_SECRET_KEY para sincronizar el dataset.", 1);
  }

  const envText = readEnvText(root);
  const created = await langfuseRequest(DATASETS_V2_API, {
    ...config,
    method: "POST",
    body: {
      name: dataset.name,
      description: dataset.description || "",
      metadata: { source: "delivery-workflow" },
    },
    fetchImpl,
  });
  if (!created.ok) {
    throw new EvalLangfuseError(
      `Langfuse rechazó el dataset ${dataset.name} (HTTP ${created.status}).`,
      1,
    );
  }

  let items = 0;
  for (const item of dataset.items) {
    const langfuseId = `${dataset.name}--${item.id}`.slice(0, 255);
    const posted = await langfuseRequest(DATASET_ITEMS_API, {
      ...config,
      method: "POST",
      body: {
        datasetName: dataset.name,
        id: langfuseId,
        input: { text: maskSecrets(item.input, envText) },
        expectedOutput: item.expected ? { text: maskSecrets(item.expected, envText) } : {},
        metadata: {
          source: item.source,
          itemId: item.id,
          actual: item.actual ? maskSecrets(item.actual, envText) : "",
        },
        ...(item.traceId ? { sourceTraceId: item.traceId } : {}),
      },
      fetchImpl,
    });
    if (!posted.ok) {
      throw new EvalLangfuseError(
        `Langfuse rechazó el ítem ${item.id} del dataset ${dataset.name} (HTTP ${posted.status}).`,
        1,
      );
    }
    item.langfuseItemId = posted.body?.id ?? langfuseId;
    items += 1;
  }
  saveDataset(root, dataset);
  return { synced: true, dataset: dataset.name, id: created.body?.id ?? null, items };
}

export function buildJudgePrompt({ input, expected, actual }) {
  return [
    "Eres un juez de evaluación. Responde SOLO un JSON con las claves score (número 0 a 1) y reason (texto breve en español).",
    "Criterio: ¿la salida actual cumple lo esperado respecto a la entrada?",
    `Entrada:\n${input}`,
    `Esperado:\n${expected || "(sin esperado explícito)"}`,
    `Actual:\n${actual || "(vacío)"}`,
  ].join("\n\n");
}

export function parseJudgeResponse(text) {
  const raw = String(text ?? "").trim();
  const fence = raw.match(/```(?:json)?\s*([\s\S]*?)```/);
  const candidate = fence ? fence[1].trim() : raw;
  try {
    const j = JSON.parse(candidate);
    const score = Number(j.score);
    if (!Number.isFinite(score) || score < 0 || score > 1) {
      throw new Error("score fuera de rango");
    }
    return { score, reason: String(j.reason ?? "").trim() || "sin motivo" };
  } catch {
    return { score: 0, reason: `Respuesta del juez no parseable: ${raw.slice(0, 200)}` };
  }
}

export async function callJudge(
  { model, prompt, baseUrl, apiKey = "", fetchImpl = globalThis.fetch } = {},
) {
  const config = ensureJudgeConfig({ model, baseUrl });
  const headers = { "Content-Type": "application/json", Accept: "application/json" };
  if (apiKey) headers.Authorization = `Bearer ${apiKey}`;
  let res;
  try {
    res = await fetchImpl(`${config.baseUrl}/chat/completions`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        model: config.model,
        temperature: 0,
        messages: [
          { role: "system", content: "Responde solo JSON válido." },
          { role: "user", content: prompt },
        ],
      }),
    });
  } catch (e) {
    throw new EvalLangfuseError(`Fallo al llamar al juez en ${config.baseUrl}: ${e.message}`, 1);
  }
  if (!res.ok) {
    const t = await res.text();
    throw new EvalLangfuseError(`Juez HTTP ${res.status}: ${t.slice(0, 200)}`, 1);
  }
  const body = await res.json();
  const content = body.choices?.[0]?.message?.content ?? "";
  return parseJudgeResponse(content);
}

export function experimentContract({ name, model, datasetName, results }) {
  const scores = results.map((r) => r.score);
  const avg = scores.length ? scores.reduce((a, b) => a + b, 0) / scores.length : 0;
  return {
    name,
    dataset: datasetName,
    model,
    itemCount: results.length,
    averageScore: Number(avg.toFixed(4)),
    results,
    createdAt: new Date().toISOString(),
  };
}

function otlpAttrs(map) {
  return Object.entries(map)
    .filter(([, v]) => v != null)
    .map(([key, v]) => {
      if (typeof v === "number" && Number.isFinite(v)) {
        return { key, value: Number.isInteger(v) ? { intValue: String(v) } : { doubleValue: v } };
      }
      return { key, value: { stringValue: String(v) } };
    });
}

/**
 * Experimento en Langfuse sin SDK ni runner: una traza por ítem con los
 * atributos OTEL que Langfuse usa para sintetizar el experimento.
 * Verificado contra la guía de experiments-via-opentelemetry de Langfuse.
 */
export function buildExperimentOtlpExport({ experiment, datasetName, results, judge, description = "" }) {
  const now = BigInt(Date.now()) * 1_000_000n;
  const refs = [];
  const spans = results.map((r) => {
    const traceId = randomBytes(16).toString("hex");
    const spanId = randomBytes(8).toString("hex");
    return {
      traceId,
      spanId,
      name: "experiment-item",
      kind: 1,
      startTimeUnixNano: String(now),
      endTimeUnixNano: String(now + 1_000_000n),
      attributes: otlpAttrs({
        "langfuse.experiment.id": experiment.name,
        "langfuse.experiment.name": experiment.name,
        "langfuse.experiment.dataset.id": datasetName,
        "langfuse.experiment.description": description,
        "langfuse.experiment.metadata.judgeModel": judge,
        "langfuse.experiment.item.id": r.itemId,
        "langfuse.experiment.item.root_observation_id": spanId,
        "langfuse.experiment.item.expected_output": JSON.stringify({ text: r.expected ?? "" }),
        "langfuse.observation.input": JSON.stringify({ text: r.input ?? "" }),
        "langfuse.observation.output": JSON.stringify({ text: r.actual ?? "" }),
        "langfuse.observation.name": "delivery-workflow-judge",
        "langfuse.environment": "experiment",
        "langfuse.observation.metadata.experiment": experiment.name,
        "langfuse.observation.metadata.dataset": datasetName,
        "langfuse.observation.metadata.itemId": r.itemId,
        "gen_ai.request.model": judge,
      }),
      status: { code: 1 },
    };
  });
  results.forEach((r, i) => {
    refs.push({ itemId: r.itemId, traceId: spans[i].traceId, spanId: spans[i].spanId });
  });
  return {
    body: {
      resourceSpans: [
        {
          resource: { attributes: otlpAttrs({ "service.name": "delivery-workflow-eval" }) },
          scopeSpans: [
            {
              scope: { name: "delivery-workflow.setup-langfuse.eval", version: "1" },
              spans,
            },
          ],
        },
      ],
    },
    refs,
  };
}

export async function runExperiment({
  root,
  name: datasetName,
  experiment,
  model = null,
  judgeBaseUrl = null,
  judgeApiKey = null,
  noLangfuseScores = false,
  fetchImpl = globalThis.fetch,
  actualResolver = null,
}) {
  if (!datasetName) throw new EvalLangfuseError("Falta --name del dataset.", 2);
  const dataset = loadDataset(root, datasetName);
  if (!dataset) throw new EvalLangfuseError(`No existe el dataset local ${datasetName}. Usa upsert-dataset.`, 1);
  if (!dataset.items.length) throw new EvalLangfuseError(`El dataset ${datasetName} no tiene ítems.`, 1);

  const config = judgeConfig(root);
  const judge = model || config.model;
  const baseUrl = judgeBaseUrl || config.baseUrl;
  const apiKey = judgeApiKey || config.apiKey;
  ensureJudgeConfig({ model: judge, baseUrl });

  const envText = readEnvText(root);
  const results = [];
  for (const item of dataset.items) {
    const actual =
      typeof actualResolver === "function"
        ? await actualResolver(item)
        : item.actual != null
          ? String(item.actual)
          : item.expected || "";
    const prompt = buildJudgePrompt({
      input: item.input,
      expected: item.expected,
      actual,
    });
    const judged = await callJudge({ model: judge, prompt, baseUrl, apiKey, fetchImpl });
    const maskedReason = maskSecrets(judged.reason, envText);
    results.push({
      itemId: item.id,
      score: judged.score,
      reason: maskedReason,
      traceId: item.traceId,
      input: maskSecrets(item.input, envText),
      expected: maskSecrets(item.expected, envText),
      actual: maskSecrets(actual, envText),
    });
  }

  const expName = experiment || `exp-${datasetName}-${Date.now()}`;
  const contract = experimentContract({
    name: expName,
    model: judge,
    datasetName,
    results,
  });

  const expDir = join(root, DATASETS_DIR, "experiments");
  mkdirSync(expDir, { recursive: true });
  const expPath = join(expDir, `${expName.replace(/[^A-Za-z0-9._-]+/g, "-")}.json`);
  writeFileSync(expPath, `${JSON.stringify(contract, null, 2)}\n`);

  const scorePosts = [];
  let experimentTraces = null;
  if (!noLangfuseScores) {
    const config = langfuseConfig(root);
    if (!config.enabled) {
      throw new EvalLangfuseError(
        "Falta LANGFUSE_HOST. Sin Langfuse local no se publican scores del experimento (usa --no-langfuse-scores para solo guardar el JSON local).",
        1,
      );
    }

    // Experimento: una traza por ítem vía OTLP, sin SDK ni runner del ciclo.
    const built = buildExperimentOtlpExport({
      experiment: contract,
      datasetName,
      results,
      judge,
      description: dataset.description || "",
    });
    const otlp = await postOtlp({
      host: config.host,
      publicKey: config.publicKey,
      secretKey: config.secretKey,
      body: built.body,
      fetchImpl,
    });
    const spanByItem = new Map();
    if (otlp.ok) {
      for (const ref of built.refs) spanByItem.set(ref.itemId, ref);
    }
    experimentTraces = {
      ok: otlp.ok,
      status: otlp.status,
      error: otlp.error ?? null,
      itemTraces: spanByItem.size,
    };

    for (const r of results) {
      const span = spanByItem.get(r.itemId);
      // Langfuse acepta un array en POST /api/public/scores (CreateScoresRequest).
      const body = [
        {
          name: "delivery-workflow-judge",
          value: r.score,
          comment: r.reason,
          dataType: "NUMERIC",
          ...(span ? { traceId: span.traceId, observationId: span.spanId } : r.traceId ? { traceId: r.traceId } : {}),
          metadata: {
            experiment: expName,
            dataset: datasetName,
            itemId: r.itemId,
            model: judge,
          },
        },
      ];
      const posted = await langfuseRequest(SCORES_PATH, {
        ...config,
        method: "POST",
        body,
        fetchImpl,
      });
      const rejected = Number(posted.body?.rejected ?? 0);
      const ok = posted.ok && rejected === 0;
      scorePosts.push({ itemId: r.itemId, ok, status: posted.status });
      if (!ok) {
        throw new EvalLangfuseError(
          `Langfuse rechazó el score del ítem ${r.itemId} (HTTP ${posted.status}${rejected ? `, ${rejected} rechazados` : ""}).`,
          1,
        );
      }
    }
  }

  return { experiment: contract, path: expPath, scorePosts, model: judge, experimentTraces };
}

async function resolveRoot(opts) {
  if (opts.root) return resolve(opts.root);
  return process.cwd();
}

export async function runCli(argv, deps = {}) {
  const opts = parseArgs(argv);
  if (!opts.command || !["upsert-dataset", "add-item", "run"].includes(opts.command)) {
    throw new EvalLangfuseError(USAGE, 2);
  }
  const root = await resolveRoot(opts);
  const fetchImpl = deps.fetchImpl ?? globalThis.fetch;

  if (opts.command === "upsert-dataset") {
    const local = upsertDatasetLocal({ root, name: opts.name, description: opts.description });
    const synced = opts.noLangfuseSync ? null : await syncDatasetToLangfuse({ root, name: opts.name, fetchImpl });
    return { ...local, synced };
  }

  if (opts.command === "add-item") {
    let input = opts.input;
    let expected = opts.expected;
    let actual = opts.actual;
    let source = "manual";
    let traceId = opts.traceId;
    if (opts.traceId) {
      const config = langfuseConfig(root);
      if (!config.enabled) {
        throw new EvalLangfuseError("Falta LANGFUSE_HOST para leer la traza.", 1);
      }
      const fromTrace = await fetchTraceForItem(opts.traceId, config, fetchImpl);
      input = input ?? fromTrace.input;
      expected = expected ?? fromTrace.expected;
      actual = actual ?? fromTrace.expected;
      source = "trace";
      traceId = opts.traceId;
    }
    const local = addItemLocal({
      root,
      name: opts.name,
      input,
      expected,
      actual,
      id: opts.id,
      source,
      traceId,
    });
    const synced = opts.noLangfuseSync ? null : await syncDatasetToLangfuse({ root, name: opts.name, fetchImpl });
    return { ...local, synced };
  }

  const judgeBaseUrl =
    opts.judgeBaseUrl ||
    (opts.ollamaHost ? `${opts.ollamaHost.replace(/\/$/, "")}/v1` : null);

  return runExperiment({
    root,
    name: opts.name,
    experiment: opts.experiment,
    model: opts.model,
    judgeBaseUrl,
    judgeApiKey: opts.judgeApiKey,
    noLangfuseScores: opts.noLangfuseScores,
    fetchImpl,
    actualResolver: deps.actualResolver,
  });
}

async function main() {
  try {
    const out = await runCli(process.argv.slice(2));
    process.stdout.write(`${JSON.stringify(out, null, 2)}\n`);
  } catch (e) {
    if (e instanceof EvalLangfuseError) {
      process.stderr.write(`${e.message}\n`);
      process.exit(e.code ?? 1);
    }
    throw e;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main();
}
