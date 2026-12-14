// report-feedback (TASK-06): borrador enmascarado, URL issues/new, plantilla y etiqueta.
import { test } from "node:test";
import assert from "node:assert/strict";
import { chmodSync, existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  FEEDBACK_LABEL,
  FEEDBACK_REPO,
  MAX_URL_BYTES,
  NEW_ISSUE_BASE,
  ReportFeedbackError,
  assertLangfuseUp,
  buildDraftFields,
  buildIssuesNewUrl,
  defaultTitle,
  draftFeedback,
  ensureFeedbackLabel,
  findSimilarIssues,
  formatDraftMarkdown,
  parseArgs,
  run,
  selectTrace,
} from "../.apm/skills/report-feedback/scripts/report-feedback.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const SKILL = join(root, ".apm/skills/report-feedback");
const TEMPLATE = join(root, ".github/ISSUE_TEMPLATE/feedback.yml");
const ENSURE_SH = join(SKILL, "scripts/ensure-feedback-label.sh");

function project() {
  return mkdtempSync(join(tmpdir(), "report-feedback-"));
}

function writeEnv(dir, values) {
  writeFileSync(join(dir, ".env"), `${Object.entries(values).map(([k, v]) => `${k}=${v}`).join("\n")}\n`);
}

function sampleTrace(overrides = {}) {
  return {
    id: "tr_abc123",
    name: "claude/Stop",
    metadata: {
      packageVersion: "2.3.1",
      tool: "claude",
      issue: "206",
      roundOrClose: "ronda 6",
      task: "TASK-06",
      subagent: "code-developer",
      huella: "e1f0536c4c624727",
    },
    observations: [
      {
        model: "claude-sonnet-4",
        metadata: { model: "claude-sonnet-4" },
      },
    ],
    ...overrides,
  };
}

function mockFetchFactory({
  healthOk = true,
  tracesOk = true,
  traces = [sampleTrace()],
  traceById = null,
  failNetwork = false,
} = {}) {
  return async (url) => {
    if (failNetwork) throw new Error("ECONNREFUSED");
    const u = String(url);
    if (u.includes("/api/public/health")) {
      return {
        ok: healthOk,
        status: healthOk ? 200 : 503,
        text: async () => (healthOk ? JSON.stringify({ status: "OK" }) : "down"),
      };
    }
    if (/\/api\/public\/traces\/[^/?]+/.test(u) && !u.includes("?")) {
      const id = decodeURIComponent(u.split("/traces/")[1]);
      const body = traceById?.[id] ?? traces.find((t) => t.id === id);
      return {
        ok: Boolean(body),
        status: body ? 200 : 404,
        text: async () => (body ? JSON.stringify(body) : "not found"),
      };
    }
    if (u.includes("/api/public/traces")) {
      return {
        ok: tracesOk,
        status: tracesOk ? 200 : 503,
        text: async () => (tracesOk ? JSON.stringify({ data: traces }) : "down"),
      };
    }
    return { ok: false, status: 404, text: async () => "missing" };
  };
}

test("parseArgs exige orden y valida flags", async () => {
  assert.equal(parseArgs(["draft", "--no-open"]).command, "draft");
  assert.equal(parseArgs(["draft", "--limit", "5"]).limit, 5);
  assert.throws(() => parseArgs(["draft", "--limit", "x"]), (e) => e instanceof ReportFeedbackError && e.code === 2);
  assert.throws(() => parseArgs(["draft", "--root"]), (e) => e.code === 2);
  await assert.rejects(() => run(["otra"]), (e) => e instanceof ReportFeedbackError && e.code === 2 && /Uso:/.test(e.message));
});

test("borrador_enmascarado_y_url_issues_new", async () => {
  const dir = project();
  writeEnv(dir, {
    LANGFUSE_HOST: "http://127.0.0.1:3000",
    LANGFUSE_PUBLIC_KEY: "pk-lf-public-test-key",
    LANGFUSE_SECRET_KEY: "sk-lf-secret-test-key-99",
    GITHUB_TOKEN: "ghp_abcdefghijklmnopqrstuvwxyz012345",
  });

  const opened = [];
  const ghCalls = [];
  const exec = async (cmd, args) => {
    if (cmd === "git" && args?.[0] === "rev-parse") return { ok: true, out: dir };
    if (cmd === "gh" && args?.[0] === "issue") {
      ghCalls.push(args);
      return {
        ok: true,
        out: JSON.stringify([
          {
            number: 99,
            title: "Report code-developer TASK-06 claude",
            body: "Versión 2.3.1 subagente code-developer falló en TASK-06",
            url: `https://github.com/${FEEDBACK_REPO}/issues/99`,
          },
        ]),
      };
    }
    return { ok: false, out: `no mock: ${cmd}` };
  };

  const result = await draftFeedback(
    {
      command: "draft",
      root: dir,
      expected: "La skill debía abrir issues/new con borrador.",
      happened: `Falló con token ghp_abcdefghijklmnopqrstuvwxyz012345 y clave sk-lf-secret-test-key-99`,
      title: "Report report-feedback draft URL",
      limit: 10,
      noOpen: false,
      traceId: null,
      repo: FEEDBACK_REPO,
    },
    {
      exec,
      fetchImpl: mockFetchFactory(),
      openBrowser: async (url) => {
        opened.push(url);
        return { ok: true };
      },
    },
  );

  assert.match(result.url, new RegExp(`^${NEW_ISSUE_BASE.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`));
  assert.match(result.url, /labels=feedback/);
  assert.equal(result.opened, true);
  assert.equal(opened.length, 1);
  assert.ok(result.urlBytes <= MAX_URL_BYTES);

  assert.doesNotMatch(result.draft.body, /ghp_abcdefghijklmnopqrstuvwxyz012345/);
  assert.doesNotMatch(result.draft.body, /sk-lf-secret-test-key-99/);
  assert.match(result.draft.body, /\[REDACTED\]/);
  assert.match(result.draft.body, /Qué se esperaba/);
  assert.match(result.draft.body, /Qué pasó/);
  assert.match(result.draft.body, /code-developer/);
  assert.match(result.draft.body, /ronda 6/);
  assert.match(result.draft.body, /2\.3\.1/);
  assert.match(result.draft.body, /claude/);
  assert.match(result.draft.body, /claude-sonnet-4/);
  assert.doesNotMatch(result.draft.body, /Issue:\s+206[\s\S]*Huella:[\s\S]*Ronda:[\s\S]*Task:/);

  assert.ok(result.similarIssues.length >= 1);
  assert.equal(result.similarIssues[0].number, 99);
  assert.ok(ghCalls.some((a) => a.includes("feedback")));
});

test("CB-07: Langfuse caído no inventa borrador", async () => {
  const dir = project();
  writeEnv(dir, {
    LANGFUSE_HOST: "http://127.0.0.1:3000",
    LANGFUSE_PUBLIC_KEY: "pk-lf-x",
    LANGFUSE_SECRET_KEY: "sk-lf-y",
  });

  await assert.rejects(
    () =>
      draftFeedback(
        {
          command: "draft",
          root: dir,
          expected: "x",
          happened: "y",
          title: null,
          limit: 5,
          noOpen: true,
          traceId: null,
          repo: FEEDBACK_REPO,
        },
        { fetchImpl: mockFetchFactory({ failNetwork: true }), exec: async () => ({ ok: true, out: dir }) },
      ),
    (e) => e instanceof ReportFeedbackError && /Langfuse no responde|no está arriba/i.test(e.message),
  );

  await assert.rejects(
    () =>
      assertLangfuseUp(
        { host: "http://127.0.0.1:3000", publicKey: "pk", secretKey: "sk" },
        { fetchImpl: mockFetchFactory({ healthOk: false, tracesOk: false }) },
      ),
    (e) => /no está arriba/i.test(e.message),
  );
});

test("CB-04: URL larga se acorta y avisa", () => {
  const huge = "x".repeat(12000);
  const built = buildIssuesNewUrl({
    title: "Report oversized feedback body",
    body: `## Qué pasó\n\n${huge}\n`,
  });
  assert.equal(built.truncated, true);
  assert.ok(built.bytes <= MAX_URL_BYTES);
  assert.match(built.body, /acortado|8KB/i);
});

test("selectTrace y formatDraftMarkdown sin inventar transcripción", () => {
  assert.throws(() => selectTrace([]), /no hay trazas/i);
  const t = selectTrace([sampleTrace({ id: "a" }), sampleTrace({ id: "b" })], "b");
  assert.equal(t.id, "b");
  const fields = buildDraftFields({
    expected: "ok",
    happened: "ko",
    meta: {
      subagent: "code-tester",
      roundOrClose: "ronda 1",
      packageVersion: "1.0.0",
      tool: "cursor",
      model: "gpt",
      issue: "1",
      task: "TASK-01",
      huella: "abc",
      traceId: "tr",
      name: "n",
    },
  });
  const md = formatDraftMarkdown(fields);
  assert.match(md, /Sin transcripción completa/);
  assert.match(defaultTitle(fields), /^Report /);
});

test("findSimilarIssues puntúa por señales", () => {
  const similar = findSimilarIssues(
    [
      { number: 1, title: "Unrelated", body: "nada", url: "u1" },
      { number: 2, title: "Report code-developer", body: "paquete 2.3.1 en claude", url: "u2" },
    ],
    {
      packageVersion: "2.3.1",
      subagent: "code-developer",
      tool: "claude",
      task: "TASK-06",
      model: "",
      happened: "falló",
      expected: "",
    },
    { minScore: 2 },
  );
  assert.equal(similar[0].number, 2);
});

test("ensure-label crea o reporta existente", async () => {
  const calls = [];
  const execExists = async (cmd, args) => {
    calls.push([cmd, ...args]);
    if (args.includes("list")) return { ok: true, out: JSON.stringify([{ name: "feedback" }]) };
    return { ok: false, out: "no create" };
  };
  const exists = await ensureFeedbackLabel({ exec: execExists });
  assert.equal(exists.result, "exists");

  const execCreate = async (cmd, args) => {
    if (args.includes("list")) return { ok: true, out: JSON.stringify([]) };
    if (args.includes("create")) return { ok: true, out: "" };
    return { ok: false, out: "x" };
  };
  const created = await ensureFeedbackLabel({ exec: execCreate, repo: FEEDBACK_REPO });
  assert.equal(created.result, "created");
  assert.equal(created.label, FEEDBACK_LABEL);
});

test("run draft --no-open imprime JSON", async () => {
  const dir = project();
  writeEnv(dir, {
    LANGFUSE_HOST: "http://127.0.0.1:3000",
    LANGFUSE_PUBLIC_KEY: "pk-lf-a",
    LANGFUSE_SECRET_KEY: "sk-lf-b",
  });
  const out = await run(
    ["draft", "--root", dir, "--expected", "e", "--happened", "h", "--no-open"],
    {
      fetchImpl: mockFetchFactory(),
      exec: async (cmd, args) => {
        if (cmd === "git") return { ok: true, out: dir };
        if (cmd === "gh") return { ok: true, out: "[]" };
        return { ok: false, out: cmd };
      },
      openBrowser: async () => ({ ok: true }),
    },
  );
  const json = JSON.parse(out);
  assert.equal(json.opened, false);
  assert.ok(json.url.startsWith(NEW_ISSUE_BASE));
});

test("plantilla_y_etiqueta_feedback_presentes", () => {
  assert.ok(existsSync(join(SKILL, "SKILL.md")), "SKILL.md de report-feedback");
  const skill = readFileSync(join(SKILL, "SKILL.md"), "utf8");
  assert.match(skill, /^name:\s*report-feedback\s*$/m);
  assert.match(skill, /delivery-workflow\/references\/tool-paths\.md/);
  assert.match(skill, /feedback/);

  assert.ok(existsSync(TEMPLATE), "plantilla .github/ISSUE_TEMPLATE/feedback.yml");
  const tpl = readFileSync(TEMPLATE, "utf8");
  assert.match(tpl, /labels:\s*\[["']feedback["']\]/);
  assert.match(tpl, /Qué se esperaba/);
  assert.match(tpl, /Qué pasó/);
  assert.match(tpl, /Subagente/);
  assert.match(tpl, /Versión del paquete/);
  assert.match(tpl, /Herramienta/);
  assert.match(tpl, /Modelo/);

  assert.ok(existsSync(ENSURE_SH), "ensure-feedback-label.sh");
  const sh = readFileSync(ENSURE_SH, "utf8");
  assert.match(sh, /label=feedback/);
  assert.match(sh, /gh label create/);
  chmodSync(ENSURE_SH, 0o755);
});

test("sin LANGFUSE_HOST falla claro", async () => {
  const dir = project();
  writeFileSync(join(dir, ".env"), "FOO=1\n");
  await assert.rejects(
    () =>
      draftFeedback(
        {
          command: "draft",
          root: dir,
          expected: "a",
          happened: "b",
          title: null,
          limit: 5,
          noOpen: true,
          traceId: null,
          repo: FEEDBACK_REPO,
        },
        { fetchImpl: mockFetchFactory(), exec: async () => ({ ok: true, out: dir }) },
      ),
    (e) => /LANGFUSE_HOST/i.test(e.message),
  );
});
