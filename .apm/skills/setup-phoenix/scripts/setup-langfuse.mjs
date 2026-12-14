#!/usr/bin/env node
// setup-langfuse: detect / apply / reset [--drop-data]. JSON por stdout; textos en español.
import { execFile as execFileCb } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import {
  cpSync,
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { promisify } from "node:util";

const execFile = promisify(execFileCb);
const here = dirname(fileURLToPath(import.meta.url));

export class SetupLangfuseError extends Error {
  constructor(message, code = 1) {
    super(message);
    this.code = code;
  }
}

export const ASSETS_DIR = join(here, "..", "assets");
export const COMPOSE_TEMPLATE = join(ASSETS_DIR, "langfuse", "docker-compose.yml");
export const OPENCODE_PLUGIN_SRC = join(ASSETS_DIR, "opencode-plugin");
export const LANGFUSE_DIR = ".langfuse";
export const STATE_FILE = "apply-state.json";
export const LANGFUSE_PORT = 3000;
export const LANGFUSE_HOST_DEFAULT = `http://127.0.0.1:${LANGFUSE_PORT}`;
export const RETENTION_DAYS = 30;
// El juez no tiene modelo ni proveedor por defecto: la persona los configura.
export const JUDGE_MODEL_DEFAULT = "";
export const PROJECT_ENV_KEYS = [
  "LANGFUSE_HOST",
  "LANGFUSE_PUBLIC_KEY",
  "LANGFUSE_SECRET_KEY",
  "LANGFUSE_JUDGE_BASE_URL",
  "LANGFUSE_JUDGE_API_KEY",
  "LANGFUSE_JUDGE_MODEL",
];
export const MARK = "setup-langfuse";
export const OPENCODE_PLUGIN_DIR = ".opencode/plugins/delivery-workflow-langfuse";
export const OPENCODE_PLUGIN_FILE = `${OPENCODE_PLUGIN_DIR}/index.ts`;

// Rutas candidatas para el script común send.mjs (OpenCode V2 + Claude + paquete local).
export const TELEMETRY_SCRIPT_CANDIDATES = [
  ".agents/skills/setup-langfuse/scripts/telemetry/send.mjs",
  ".claude/skills/setup-langfuse/scripts/telemetry/send.mjs",
  ".apm/skills/setup-langfuse/scripts/telemetry/send.mjs",
];

export const SANDBOX_ENTRIES = {
  claude: ["localhost", "127.0.0.1"],
  cursor: ["localhost", "127.0.0.1"],
  codex: ["localhost", "127.0.0.1"],
};

export const USAGE = [
  "Uso: setup-langfuse.mjs <detect|apply|reset> --tool opencode|claude|cursor|codex [opciones]",
  "  detect       Estado de Docker, contenedores, hooks, sandbox y variables LANGFUSE_* (sin secretos). No escribe.",
  "  apply        Comprueba Docker; escribe .langfuse/, LANGFUSE_* en .env, sandbox localhost, hooks/plugin de telemetría; arranca compose.",
  "  reset        Quita hooks/plugin y revierte sandbox/registro. Con --tool, solo los de esa herramienta. Con --drop-data borra también .langfuse/ de inmediato.",
  "--tool es obligatorio en detect y apply: la misma herramienta que en apm install --target. Solo se registra su adaptador.",
  "Opciones: --tool HERRAMIENTA  --drop-data  --root RUTA  --skip-docker",
].join("\n");

const sha256 = (text) => createHash("sha256").update(text, "utf8").digest("hex");

export async function tryRun(cmd, args, opts = {}) {
  try {
    const { stdout, stderr } = await execFile(cmd, args, {
      timeout: opts.timeout ?? 20000,
      windowsHide: true,
      cwd: opts.cwd,
      env: opts.env ? { ...process.env, ...opts.env } : process.env,
      maxBuffer: 8 * 1024 * 1024,
    });
    return { ok: true, out: String(stdout ?? "").trim(), stderr: String(stderr ?? "").trim() };
  } catch (e) {
    return {
      ok: false,
      out: String(e.stderr ?? e.stdout ?? e.message ?? "").trim(),
      missing: e.code === "ENOENT",
    };
  }
}

export function parseArgs(argv) {
  const [command, ...rest] = argv;
  const opts = { command, root: null, tool: null, dropData: false, skipDocker: false };
  for (let i = 0; i < rest.length; i++) {
    const a = rest[i];
    if (a === "--root") {
      const value = rest[++i];
      if (value === undefined || value === "" || value.startsWith("--")) {
        throw new SetupLangfuseError("--root necesita una ruta.", 2);
      }
      opts.root = value;
    } else if (a === "--tool") {
      const value = rest[++i];
      if (value === undefined || value === "" || value.startsWith("--")) {
        throw new SetupLangfuseError("--tool necesita una herramienta: opencode, claude, cursor o codex.", 2);
      }
      opts.tool = value;
    } else if (a === "--drop-data") opts.dropData = true;
    else if (a === "--skip-docker") opts.skipDocker = true;
    else throw new SetupLangfuseError(`Argumento desconocido: ${a}\n${USAGE}`, 2);
  }
  return opts;
}

async function resolveRoot(opts) {
  if (opts.root) return resolve(opts.root);
  const r = await tryRun("git", ["rev-parse", "--show-toplevel"]);
  return r.ok && r.out ? resolve(r.out) : process.cwd();
}

function readText(path) {
  try {
    return readFileSync(path, "utf8");
  } catch (e) {
    if (e.code === "ENOENT") return null;
    throw e;
  }
}

function writeAtomic(path, text) {
  mkdirSync(dirname(path), { recursive: true });
  const tmp = `${path}.${process.pid}.tmp`;
  writeFileSync(tmp, text);
  renameSync(tmp, path);
}

function parseJson(text, label) {
  try {
    return JSON.parse(text);
  } catch {
    throw new SetupLangfuseError(`${label} no es JSON válido.`, 3);
  }
}

// --- .env ---

export function parseEnv(text) {
  const values = {};
  for (const raw of String(text).replace(/\r/g, "").split("\n")) {
    const m = /^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/.exec(raw);
    if (!m) continue;
    const value = m[2].trim();
    const quoted = /^(["'])(.*?)\1(?:\s+#.*)?$/.exec(value);
    const plain = quoted ? quoted[2] : value.replace(/\s+#.*$/, "").trim();
    if (plain !== "") values[m[1]] = plain;
  }
  return values;
}

export function langfuseEnvPresence(text) {
  const values = text === null ? {} : parseEnv(text);
  return Object.fromEntries(PROJECT_ENV_KEYS.map((k) => [k, Boolean(values[k])]));
}

// Inserta o actualiza claves; conserva el resto del fichero y el orden aproximado.
export function upsertEnvKeys(text, entries) {
  const lines = text === null || text === "" ? [] : String(text).replace(/\r/g, "").split("\n");
  const seen = new Set();
  const out = [];
  for (const line of lines) {
    const m = /^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=/.exec(line);
    if (m && Object.prototype.hasOwnProperty.call(entries, m[1])) {
      if (!seen.has(m[1])) {
        out.push(`${m[1]}=${entries[m[1]]}`);
        seen.add(m[1]);
      }
      continue;
    }
    out.push(line);
  }
  while (out.length && out[out.length - 1] === "") out.pop();
  const missing = Object.keys(entries).filter((k) => !seen.has(k));
  if (missing.length) {
    if (out.length && out[out.length - 1] !== "") out.push("");
    out.push(`# ${MARK}`);
    for (const k of missing) out.push(`${k}=${entries[k]}`);
  }
  return `${out.join("\n").replace(/\n*$/, "")}\n`;
}

export function removeEnvKeys(text, keys) {
  if (text === null) return { text: null, removed: [] };
  const set = new Set(keys);
  const removed = [];
  const out = [];
  for (const line of String(text).replace(/\r/g, "").split("\n")) {
    const m = /^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=/.exec(line);
    if (m && set.has(m[1])) {
      removed.push(m[1]);
      continue;
    }
    if (line.trim() === `# ${MARK}`) continue;
    out.push(line);
  }
  while (out.length && out[out.length - 1] === "") out.pop();
  return { text: out.length ? `${out.join("\n")}\n` : "", removed: [...new Set(removed)] };
}

const ENV_EXAMPLE_BLOCK = [
  "",
  "# Opcional. Monitoreo local con Langfuse (`setup-langfuse`). Sin LANGFUSE_HOST no se envían trazas.",
  `# LANGFUSE_HOST=${LANGFUSE_HOST_DEFAULT}`,
  "# LANGFUSE_PUBLIC_KEY=",
  "# LANGFUSE_SECRET_KEY=",
  "# Opcional. Juez de eval.mjs sin valor por defecto: configura el proveedor y el modelo.",
  "# LANGFUSE_JUDGE_BASE_URL=",
  "# LANGFUSE_JUDGE_API_KEY=",
  "# LANGFUSE_JUDGE_MODEL=",
].join("\n");

export function ensureEnvExample(text) {
  const base = text === null ? "# Copia este fichero como `.env`.\n" : text;
  if (/LANGFUSE_HOST/.test(base) && /LANGFUSE_JUDGE_MODEL/.test(base)) {
    return { text: base.endsWith("\n") ? base : `${base}\n`, result: "unchanged" };
  }
  const cleaned = base.replace(/\n*$/, "");
  return { text: `${cleaned}${ENV_EXAMPLE_BLOCK}\n`, result: text === null ? "created" : "updated" };
}

// --- Sandbox ---

export function mergeClaudeSandbox(text, entries = SANDBOX_ENTRIES.claude) {
  const data = text === null ? {} : parseJson(text, ".claude/settings.json");
  data.sandbox ??= {};
  data.sandbox.network ??= {};
  const list = Array.isArray(data.sandbox.network.allowedDomains) ? [...data.sandbox.network.allowedDomains] : [];
  const added = [];
  for (const e of entries) {
    if (!list.includes(e)) {
      list.push(e);
      added.push(e);
    }
  }
  data.sandbox.network.allowedDomains = list;
  // No activar sandbox.enabled
  const next = `${JSON.stringify(data, null, 2)}\n`;
  return {
    text: next,
    added,
    result: added.length === 0 ? "unchanged" : text === null ? "created" : "updated",
  };
}

export function revertClaudeSandbox(text, entries) {
  if (text === null) return { text: null, removed: [], result: "missing" };
  const data = parseJson(text, ".claude/settings.json");
  const list = Array.isArray(data?.sandbox?.network?.allowedDomains) ? data.sandbox.network.allowedDomains : [];
  const remove = new Set(entries ?? []);
  const nextList = list.filter((e) => !remove.has(e));
  const removed = list.filter((e) => remove.has(e));
  if (!data.sandbox) return { text, removed: [], result: "unchanged" };
  if (!data.sandbox.network) return { text, removed: [], result: "unchanged" };
  data.sandbox.network.allowedDomains = nextList;
  return { text: `${JSON.stringify(data, null, 2)}\n`, removed, result: removed.length ? "updated" : "unchanged" };
}

export function mergeCursorSandbox(text, entries = SANDBOX_ENTRIES.cursor) {
  const data = text === null ? {} : parseJson(text, ".cursor/sandbox.json");
  data.networkPolicy ??= {};
  const list = Array.isArray(data.networkPolicy.allow) ? [...data.networkPolicy.allow] : [];
  const added = [];
  for (const e of entries) {
    if (!list.includes(e)) {
      list.push(e);
      added.push(e);
    }
  }
  data.networkPolicy.allow = list;
  const next = `${JSON.stringify(data, null, 2)}\n`;
  return { text: next, added, result: added.length ? (text === null ? "created" : "updated") : "unchanged" };
}

export function revertCursorSandbox(text, entries) {
  if (text === null) return { text: null, removed: [], result: "missing" };
  const data = parseJson(text, ".cursor/sandbox.json");
  const list = Array.isArray(data?.networkPolicy?.allow) ? data.networkPolicy.allow : [];
  const remove = new Set(entries ?? []);
  const nextList = list.filter((e) => !remove.has(e));
  const removed = list.filter((e) => remove.has(e));
  if (!data.networkPolicy) return { text, removed: [], result: "unchanged" };
  data.networkPolicy.allow = nextList;
  return { text: `${JSON.stringify(data, null, 2)}\n`, removed, result: removed.length ? "updated" : "unchanged" };
}

function ensureCodexDomainLines(text, entries) {
  const blockHeader = "[permissions.github-net.network.domains]";
  const lines = String(text ?? "").replace(/\r/g, "").split("\n");
  let idx = lines.findIndex((l) => l.trim() === blockHeader);
  const added = [];
  if (idx === -1) {
    if (lines.length && lines[lines.length - 1] !== "") lines.push("");
    lines.push(blockHeader);
    idx = lines.length - 1;
  }
  const existing = new Set();
  for (let i = idx + 1; i < lines.length; i++) {
    if (/^\s*\[/.test(lines[i])) break;
    const m = /^\s*"([^"]+)"\s*=\s*"allow"\s*$/.exec(lines[i]);
    if (m) existing.add(m[1]);
  }
  let insertAt = idx + 1;
  while (insertAt < lines.length && !/^\s*\[/.test(lines[insertAt])) insertAt++;
  for (const e of entries) {
    if (existing.has(e)) continue;
    lines.splice(insertAt, 0, `"${e}" = "allow"`);
    insertAt++;
    added.push(e);
  }
  return { text: `${lines.join("\n").replace(/\n*$/, "")}\n`, added };
}

export function mergeCodexSandbox(text, entries = SANDBOX_ENTRIES.codex) {
  const base =
    text ??
    [
      'default_permissions = "github-net"',
      "",
      "[features]",
      "network_proxy = true",
      "",
      "[permissions.github-net]",
      'extends = ":workspace"',
      "",
      "[permissions.github-net.network]",
      "enabled = true",
      "",
      "[permissions.github-net.network.domains]",
    ].join("\n") + "\n";
  const { text: next, added } = ensureCodexDomainLines(base, entries);
  return { text: next, added, result: added.length ? (text === null ? "created" : "updated") : "unchanged" };
}

export function revertCodexSandbox(text, entries) {
  if (text === null) return { text: null, removed: [], result: "missing" };
  const remove = new Set(entries ?? []);
  const removed = [];
  const lines = String(text).replace(/\r/g, "").split("\n");
  const out = [];
  for (const line of lines) {
    const m = /^\s*"([^"]+)"\s*=\s*"allow"\s*$/.exec(line);
    if (m && remove.has(m[1])) {
      removed.push(m[1]);
      continue;
    }
    out.push(line);
  }
  return { text: `${out.join("\n").replace(/\n*$/, "")}\n`, removed, result: removed.length ? "updated" : "unchanged" };
}

export function sandboxPresence(root) {
  const claudeText = readText(join(root, ".claude", "settings.json"));
  const cursorText = readText(join(root, ".cursor", "sandbox.json"));
  const codexText = readText(join(root, ".codex", "config.toml"));
  const claudeList = claudeText ? parseJson(claudeText, ".claude/settings.json")?.sandbox?.network?.allowedDomains ?? [] : [];
  const cursorList = cursorText ? parseJson(cursorText, ".cursor/sandbox.json")?.networkPolicy?.allow ?? [] : [];
  const codexHas = (host) => (codexText ? new RegExp(`"${host}"\\s*=\\s*"allow"`).test(codexText) : false);
  return {
    claude: {
      file: ".claude/settings.json",
      exists: claudeText !== null,
      localhost: SANDBOX_ENTRIES.claude.every((e) => claudeList.includes(e)),
    },
    cursor: {
      file: ".cursor/sandbox.json",
      exists: cursorText !== null,
      localhost: SANDBOX_ENTRIES.cursor.every((e) => cursorList.includes(e)),
    },
    codex: {
      file: ".codex/config.toml",
      exists: codexText !== null,
      localhost: SANDBOX_ENTRIES.codex.every((e) => codexHas(e)),
    },
    opencode: { file: null, exists: false, localhost: null, note: "N/A: OpenCode no tiene allowlist de sandbox de proyecto" },
  };
}

// --- apm approve (hooks ejecutables) ---

/**
 * Si el manifiesto del proyecto (o del paquete) declara `executables`,
 * recuerda aprobar con `apm approve`. Sin bloque executables, no exige nada.
 */
export function executablesApproveNotes(apmYmlText, packageRef = "venturars/delivery-workflow") {
  if (!apmYmlText || !/^\s*executables\s*:/m.test(apmYmlText)) {
    return [
      "Si el paquete declara executables (hooks) y APM tiene el gate activo, ejecuta `apm approve` para esos artefactos.",
    ];
  }
  return [
    `Este proyecto declara executables en apm.yml: ejecuta \`apm approve ${packageRef}\` (o \`apm approve --pending\`) para los hooks/plugins que APM instale.`,
  ];
}

// --- Hooks / plugin ---

export function skillCommandPath(tool, adapterFile) {
  if (tool === "claude") return `node "\${CLAUDE_PROJECT_DIR}/.agents/skills/setup-langfuse/scripts/telemetry/adapters/${adapterFile}"`;
  return `node .agents/skills/setup-langfuse/scripts/telemetry/adapters/${adapterFile}`;
}

function claudeHook(command) {
  return [{ hooks: [{ type: "command", command, async: true }] }];
}

export function buildClaudeHooks() {
  const cmd = skillCommandPath("claude", "claude.mjs");
  return {
    SessionStart: claudeHook(cmd),
    UserPromptSubmit: claudeHook(cmd),
    SubagentStart: claudeHook(cmd),
    PostToolUse: [{ matcher: "Agent|Task", hooks: [{ type: "command", command: cmd, async: true }] }],
    PostToolUseFailure: [{ matcher: "Agent|Task", hooks: [{ type: "command", command: cmd, async: true }] }],
    SubagentStop: claudeHook(cmd),
    Stop: claudeHook(cmd),
    StopFailure: claudeHook(cmd),
    SessionEnd: claudeHook(cmd),
    PreModelSwitch: claudeHook(cmd),
    PostModelSwitch: claudeHook(cmd),
  };
}

export function buildCursorHooks() {
  const cmd = skillCommandPath("cursor", "cursor.mjs");
  return {
    version: 1,
    hooks: {
      sessionStart: [{ command: cmd }],
      beforeSubmitPrompt: [{ command: cmd }],
      subagentStart: [{ command: cmd }],
      subagentStop: [{ command: cmd }],
      stop: [{ command: cmd }],
      sessionEnd: [{ command: cmd }],
      afterAgentResponse: [{ command: cmd }],
      afterAgentThought: [{ command: cmd }],
      preToolUse: [{ command: cmd }],
      postToolUse: [{ command: cmd }],
      postToolUseFailure: [{ command: cmd }],
      afterShellExecution: [{ command: cmd }],
      afterMCPExecution: [{ command: cmd }],
    },
  };
}

export function buildCodexHooks() {
  const cmd = skillCommandPath("codex", "codex.mjs");
  const entry = (event, async = true) => ({ hooks: [{ type: "command", command: cmd, async }] });
  return {
    SessionStart: entry("SessionStart"),
    UserPromptSubmit: entry("UserPromptSubmit"),
    SubagentStart: entry("SubagentStart"),
    PreModelRequest: { hooks: [{ type: "command", command: cmd, async: false }] },
    PostModelRequest: entry("PostModelRequest"),
    PostToolUse: entry("PostToolUse"),
    SubagentStop: entry("SubagentStop", false),
    Stop: entry("Stop"),
    SessionEnd: entry("SessionEnd", false),
  };
}

function isOurClaudeCommand(command) {
  return typeof command === "string" && command.includes("setup-langfuse/scripts/telemetry/adapters/claude.mjs");
}

export function mergeClaudeHooks(settingsText) {
  const data = settingsText === null ? {} : parseJson(settingsText, ".claude/settings.json");
  const ours = buildClaudeHooks();
  data.hooks ??= {};
  let changed = false;
  for (const [event, handlers] of Object.entries(ours)) {
    const current = Array.isArray(data.hooks[event]) ? data.hooks[event] : [];
    const withoutOurs = current.filter((h) => {
      const cmds = (h.hooks ?? []).map((x) => x.command);
      return !cmds.some(isOurClaudeCommand);
    });
    const next = [...withoutOurs, ...handlers];
    if (JSON.stringify(current) !== JSON.stringify(next)) changed = true;
    data.hooks[event] = next;
  }
  return {
    text: `${JSON.stringify(data, null, 2)}\n`,
    result: settingsText === null ? "created" : changed ? "updated" : "unchanged",
  };
}

export function removeClaudeHooks(settingsText) {
  if (settingsText === null) return { text: null, result: "missing" };
  const data = parseJson(settingsText, ".claude/settings.json");
  if (!data.hooks) return { text: settingsText, result: "unchanged" };
  let changed = false;
  for (const event of Object.keys(data.hooks)) {
    const before = data.hooks[event];
    if (!Array.isArray(before)) continue;
    const next = before.filter((h) => {
      const cmds = (h.hooks ?? []).map((x) => x.command);
      return !cmds.some(isOurClaudeCommand);
    });
    if (next.length !== before.length) changed = true;
    if (next.length === 0) delete data.hooks[event];
    else data.hooks[event] = next;
  }
  if (data.hooks && Object.keys(data.hooks).length === 0) delete data.hooks;
  return { text: `${JSON.stringify(data, null, 2)}\n`, result: changed ? "updated" : "unchanged" };
}

function fileManagedState(existing, expected, stateHash) {
  if (existing === null) return "missing";
  if (stateHash && sha256(existing) === stateHash) return "managed";
  if (existing === expected) return "managed";
  return "edited";
}

// Un fichero sin hash en el estado es nuevo para la skill: se puede escribir.
// Con hash guardado, cualquier cambio desde la última escritura es manual.
export function wasEditedByHand(text, previousHash) {
  return text !== null && Boolean(previousHash) && sha256(text) !== previousHash;
}

function conservedWarning(path) {
  return `${path} está editado a mano: se conserva.`;
}

export function writeManagedJson(path, data, previousHash) {
  const text = `${JSON.stringify(data, null, 2)}\n`;
  const existing = readText(path);
  const state = fileManagedState(existing, text, previousHash);
  if (state === "edited") return { path, result: "conserved", hash: previousHash ?? null, warning: conservedWarning(path) };
  writeAtomic(path, text);
  return { path, result: existing === null ? "created" : existing === text ? "unchanged" : "updated", hash: sha256(text) };
}

export function removeManagedFile(path, previousHash) {
  const existing = readText(path);
  if (existing === null) return { path, result: "missing" };
  if (wasEditedByHand(existing, previousHash)) {
    return { path, result: "conserved", warning: conservedWarning(path) };
  }
  rmSync(path, { force: true });
  return { path, result: "removed" };
}

export function findTelemetryScript(root) {
  for (const rel of TELEMETRY_SCRIPT_CANDIDATES) {
    const path = join(root, rel);
    if (existsSync(path)) return path;
  }
  return null;
}

function safeReason(e) {
  const name = e && typeof e === "object" && typeof e.name === "string" ? e.name : "Error";
  const message = e && typeof e === "object" && typeof e.message === "string" ? e.message : String(e ?? "");
  return message ? `${name}: ${message}` : name;
}

/**
 * Verificación real del plugin OpenCode, no solo `existsSync(index.ts)`:
 * - `registered`: el fichero existe.
 * - `loaded`: el módulo carga (import dinámico) y exporta `setup`.
 * - `subscribe`: `ctx.event.subscribe` existe y el plugin se suscribe.
 * - `testSend`: un envío de prueba real por el mismo camino `node send.mjs` (spawn + JSON stdin) no falla.
 * - `sent`: si el envío de prueba llegó a Langfuse (solo si hay LANGFUSE_* y responde; null si no se puede saber).
 * Sin secretos en `reasons`.
 */
export async function checkOpenCodePlugin(root, opts = {}) {
  const file = join(root, OPENCODE_PLUGIN_FILE);
  const check = {
    file: OPENCODE_PLUGIN_DIR,
    registered: existsSync(file),
    loaded: false,
    subscribe: false,
    testSend: false,
    sent: null,
    script: null,
    reasons: [],
  };
  if (!check.registered) {
    check.reasons.push(`falta ${OPENCODE_PLUGIN_FILE}`);
    return check;
  }

  // 1. El plugin carga de verdad.
  let mod = null;
  try {
    mod = await import(`${pathToFileURL(file).href}?t=${Date.now()}`);
  } catch (e) {
    check.reasons.push(`no carga el plugin: ${safeReason(e)}`);
    return check;
  }
  const setup = typeof mod?.setup === "function" ? mod.setup : typeof mod?.default?.setup === "function" ? mod.default.setup : null;
  check.loaded = setup !== null;
  if (!setup) {
    check.reasons.push("el plugin no exporta setup()");
    return check;
  }

  // 2. `ctx.event.subscribe` existe y el plugin se suscribe (sin eventos reales aquí).
  const emptyEvents = async function* () {};
  let subscribeCalled = false;
  const ctx = {
    location: { directory: root },
    event: {
      subscribe: (subOpts) => {
        subscribeCalled = true;
        return emptyEvents();
      },
    },
  };
  try {
    const cleanup = await setup(ctx);
    check.subscribe = typeof ctx.event.subscribe === "function" && subscribeCalled;
    if (typeof cleanup === "function") cleanup();
    if (!check.subscribe) check.reasons.push("ctx.event.subscribe no está disponible o el plugin no se suscribe");
  } catch (e) {
    check.reasons.push(`setup con ctx.event.subscribe falló: ${safeReason(e)}`);
  }

  // 3. Envío de prueba real por el camino del plugin (`node send.mjs`, JSON por stdin).
  if (opts.testSend === false) return check;
  const script = findTelemetryScript(root);
  check.script = script;
  if (!script) {
    check.reasons.push("no se encontró scripts/telemetry/send.mjs");
    return check;
  }
  const spawnTelemetry = typeof mod?.spawnTelemetry === "function" ? mod.spawnTelemetry : null;
  const mapOpenCodeEvent = typeof mod?.mapOpenCodeEvent === "function" ? mod.mapOpenCodeEvent : null;
  if (!spawnTelemetry) {
    check.reasons.push("el plugin no exporta spawnTelemetry");
    return check;
  }
  try {
    const testEvent = { type: "session.execution.succeeded", properties: { sessionID: "setup-langfuse-check", agent: "setup-langfuse-check" } };
    const mapped = mapOpenCodeEvent ? mapOpenCodeEvent(testEvent) : {};
    const payload = {
      tool: "opencode",
      harnessEvent: "session.execution.succeeded",
      sessionId: "setup-langfuse-check",
      ...mapped,
      sessionId: mapped.sessionId ?? "setup-langfuse-check",
      harnessEvent: mapped.harnessEvent ?? "session.execution.succeeded",
    };
    // Envío de prueba sin escribir: no encola fallos (`SETUP_LANGFUSE_NO_QUEUE`).
    const child = await spawnTelemetry(script, payload, root, { env: { ...process.env, SETUP_LANGFUSE_NO_QUEUE: "1" } });
    check.testSend = child?.ok === true;
    check.sent = child?.result?.sent === true ? true : child?.result ? false : null;
    if (!check.testSend) {
      check.reasons.push(`envío de prueba no completado${child?.error ? `: ${child.error}` : ""}`);
    }
    if (child?.result?.sent === false && child?.result?.reason) {
      check.reasons.push(`envío de prueba no llegó a Langfuse: ${child.result.reason}`);
    }
  } catch (e) {
    check.reasons.push(`envío de prueba falló: ${safeReason(e)}`);
  }
  return check;
}

export async function hooksPresence(root, opts = {}) {
  const claude = readText(join(root, ".claude", "settings.json"));
  const cursor = readText(join(root, ".cursor", "hooks.json"));
  const codex = readText(join(root, ".codex", "hooks.json"));
  const claudeHas = claude ? /setup-langfuse\/scripts\/telemetry\/adapters\/claude\.mjs/.test(claude) : false;
  const cursorHas = cursor ? /setup-langfuse\/scripts\/telemetry\/adapters\/cursor\.mjs/.test(cursor) : false;
  const codexHas = codex ? /setup-langfuse\/scripts\/telemetry\/adapters\/codex\.mjs/.test(codex) : false;
  const opencode = await checkOpenCodePlugin(root, opts.opencode ?? {});
  return {
    claude: { file: ".claude/settings.json", registered: claudeHas },
    cursor: { file: ".cursor/hooks.json", registered: cursorHas },
    codex: { file: ".codex/hooks.json", registered: codexHas },
    opencode,
  };
}

// --- Langfuse dir / compose ---

export function ensureLangfuseDir(root) {
  const dir = join(root, LANGFUSE_DIR);
  mkdirSync(dir, { recursive: true });
  const ignore = join(dir, ".gitignore");
  if (readText(ignore) !== "*\n") writeFileSync(ignore, "*\n");
  return dir;
}

// Actualiza únicamente la imagen antigua de ClickHouse y conserva el Compose local.
export function updateLegacyClickHouseImage(compose) {
  const servicePattern = /(^  clickhouse:\r?\n)([\s\S]*?)(?=^  [^\s#][^:\r\n]*:|^[^\s#][^:\r\n]*:|$(?![\s\S]))/m;
  return compose.replace(servicePattern, (service, header, body) =>
    header + body.replace(
      /^    image: docker\.io\/clickhouse\/clickhouse-server:24\.8\.14\.39(?=\r?$)/m,
      "    image: docker.io/clickhouse/clickhouse-server:25.12.11.4",
    ),
  );
}

function ensureComposeTemplate(root) {
  const composeDest = join(root, LANGFUSE_DIR, "docker-compose.yml");
  if (!existsSync(composeDest)) {
    cpSync(COMPOSE_TEMPLATE, composeDest);
    return;
  }
  const currentCompose = readFileSync(composeDest, "utf8");
  const updatedCompose = updateLegacyClickHouseImage(currentCompose);
  if (updatedCompose !== currentCompose) writeFileSync(composeDest, updatedCompose, "utf8");
}

export function writeComposeFiles(root, secrets) {
  const dir = ensureLangfuseDir(root);
  ensureComposeTemplate(root);
  const envLines = Object.entries(secrets).map(([k, v]) => `${k}=${v}`);
  writeAtomic(join(dir, ".env"), `${envLines.join("\n")}\n`);
  return { dir, compose: `${LANGFUSE_DIR}/docker-compose.yml` };
}

export function generateSecrets(random = randomBytes) {
  const postgresPassword = random(16).toString("hex");
  const minioPassword = random(16).toString("hex");
  const redisAuth = random(16).toString("hex");
  const clickhousePassword = random(16).toString("hex");
  const publicKey = `pk-lf-${random(16).toString("hex")}`;
  const secretKey = `sk-lf-${random(32).toString("hex")}`;
  const userPassword = random(12).toString("hex");
  return {
    TELEMETRY_ENABLED: "false",
    NEXTAUTH_URL: LANGFUSE_HOST_DEFAULT,
    POSTGRES_USER: "postgres",
    POSTGRES_PASSWORD: postgresPassword,
    POSTGRES_DB: "postgres",
    DATABASE_URL: `postgresql://postgres:${postgresPassword}@postgres:5432/postgres`,
    SALT: random(16).toString("hex"),
    ENCRYPTION_KEY: random(32).toString("hex"),
    NEXTAUTH_SECRET: random(32).toString("hex"),
    CLICKHOUSE_USER: "clickhouse",
    CLICKHOUSE_PASSWORD: clickhousePassword,
    REDIS_AUTH: redisAuth,
    MINIO_ROOT_USER: "minio",
    MINIO_ROOT_PASSWORD: minioPassword,
    LANGFUSE_S3_EVENT_UPLOAD_SECRET_ACCESS_KEY: minioPassword,
    LANGFUSE_S3_MEDIA_UPLOAD_SECRET_ACCESS_KEY: minioPassword,
    LANGFUSE_INIT_ORG_ID: "delivery-workflow",
    LANGFUSE_INIT_ORG_NAME: "delivery-workflow",
    LANGFUSE_INIT_PROJECT_ID: "delivery-workflow",
    LANGFUSE_INIT_PROJECT_NAME: "delivery-workflow",
    LANGFUSE_INIT_PROJECT_PUBLIC_KEY: publicKey,
    LANGFUSE_INIT_PROJECT_SECRET_KEY: secretKey,
    LANGFUSE_INIT_USER_EMAIL: "local@langfuse.local",
    LANGFUSE_INIT_USER_NAME: "local",
    LANGFUSE_INIT_USER_PASSWORD: userPassword,
    _publicKey: publicKey,
    _secretKey: secretKey,
  };
}

function loadState(root) {
  const text = readText(join(root, LANGFUSE_DIR, STATE_FILE));
  if (!text) return null;
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

function saveState(root, state) {
  ensureLangfuseDir(root);
  writeAtomic(join(root, LANGFUSE_DIR, STATE_FILE), `${JSON.stringify(state, null, 2)}\n`);
}

// --- Docker ---

export async function checkDocker(run = tryRun) {
  const docker = await run("docker", ["info", "--format", "{{.ServerVersion}}"]);
  return {
    ok: docker.ok,
    detail: docker.ok
      ? `Docker ${docker.out}`
      : docker.missing
        ? "Docker no está instalado."
        : "Docker no responde: arranca Docker Desktop o el servicio.",
  };
}

export async function composeStatus(root, run = tryRun) {
  const compose = join(root, LANGFUSE_DIR, "docker-compose.yml");
  if (!existsSync(compose)) return { exists: false, running: false, detail: `${LANGFUSE_DIR}/docker-compose.yml ausente` };
  const ps = await run("docker", ["compose", "-f", compose, "--env-file", join(root, LANGFUSE_DIR, ".env"), "ps", "--format", "json"], {
    cwd: join(root, LANGFUSE_DIR),
    timeout: 60000,
  });
  if (!ps.ok) return { exists: true, running: false, detail: "docker compose ps falló" };
  const lines = ps.out
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean);
  let running = false;
  const consider = (row) => {
    if (!row || typeof row !== "object") return;
    const state = String(row.State ?? row.Status ?? "").trim();
    const status = String(row.Status ?? row.State ?? "").trim();
    const health = String(row.Health ?? row.health ?? "").trim();
    if (/running|up/i.test(state) || /running|up/i.test(status) || /healthy/i.test(health)) running = true;
  };
  for (const line of lines) {
    try {
      const parsed = JSON.parse(line);
      const rows = Array.isArray(parsed) ? parsed : [parsed];
      for (const row of rows) consider(row);
    } catch {
      if (/running|up|healthy/i.test(line)) running = true;
    }
  }
  return { exists: true, running, detail: running ? "contenedores en marcha" : "compose presente; contenedores no en marcha" };
}

export async function composeUp(root, run = tryRun) {
  const dir = join(root, LANGFUSE_DIR);
  const compose = join(dir, "docker-compose.yml");
  const envFile = join(dir, ".env");
  const r = await run("docker", ["compose", "-f", compose, "--env-file", envFile, "up", "-d"], { cwd: dir, timeout: 600000 });
  if (!r.ok) throw new SetupLangfuseError(`No se pudo arrancar Langfuse con Docker Compose: ${r.out}`, 4);
  return { result: "started", detail: r.out || "docker compose up -d" };
}

export async function composeDown(root, run = tryRun, { volumes = false } = {}) {
  const dir = join(root, LANGFUSE_DIR);
  const compose = join(dir, "docker-compose.yml");
  if (!existsSync(compose)) return { result: "missing" };
  const args = ["compose", "-f", compose, "--env-file", join(dir, ".env"), "down"];
  if (volumes) args.push("-v");
  const r = await run("docker", args, { cwd: dir, timeout: 180000 });
  return { result: r.ok ? "stopped" : "failed", detail: r.out };
}

export const LANGFUSE_TOOLS = ["opencode", "claude", "cursor", "codex"];

export function requireTool(tool, command = "apply") {
  if (!tool) {
    throw new SetupLangfuseError(
      `${command} necesita --tool ${LANGFUSE_TOOLS.join("|")}: la misma herramienta que en apm install --target. Solo se registra su adaptador.`,
      2,
    );
  }
  if (!LANGFUSE_TOOLS.includes(tool)) throw new SetupLangfuseError(`Herramienta desconocida: ${tool}. Usa ${LANGFUSE_TOOLS.join("|")}.`, 2);
  return tool;
}

// --- Órdenes ---

export async function detect({ root, tool, run = tryRun, hooks = {} }) {
  requireTool(tool, "detect");
  const docker = await checkDocker(run);
  const containers = docker.ok ? await composeStatus(root, run) : { exists: false, running: false, detail: "Docker no disponible" };
  const envText = readText(join(root, ".env"));
  const presence = await hooksPresence(root, hooks);
  const others = LANGFUSE_TOOLS.filter((t) => t !== tool && presence[t]?.registered);
  return {
    tool,
    docker,
    containers,
    hooks: presence,
    otherToolsRegistered: others,
    sandbox: sandboxPresence(root),
    env: { exists: envText !== null, keysPresent: langfuseEnvPresence(envText) },
    langfuseDir: { exists: existsSync(join(root, LANGFUSE_DIR)) },
    retentionDays: RETENTION_DAYS,
  };
}

const SANDBOX_FILES = { claude: ".claude/settings.json", cursor: ".cursor/sandbox.json", codex: ".codex/config.toml" };
const HOOK_FILES = { cursor: ".cursor/hooks.json", codex: ".codex/hooks.json" };

// Registra el adaptador y el sandbox de una herramienta. Devuelve los resultados y los hashes que guardar.
function registerTool(root, tool, existingState, warnings) {
  const files = {};
  if (tool === "opencode") {
    const pluginDest = join(root, OPENCODE_PLUGIN_DIR);
    const pluginPath = join(root, OPENCODE_PLUGIN_FILE);
    const pluginSrcText = readText(join(OPENCODE_PLUGIN_SRC, "index.ts")) ?? "";
    const pluginBefore = readText(pluginPath);
    const pluginEdited = wasEditedByHand(pluginBefore, existingState?.files?.[OPENCODE_PLUGIN_FILE]);
    let result;
    if (pluginEdited) {
      warnings.push(conservedWarning(OPENCODE_PLUGIN_FILE));
      result = "conserved";
    } else if (pluginBefore === pluginSrcText) {
      result = "unchanged";
    } else {
      mkdirSync(pluginDest, { recursive: true });
      writeAtomic(pluginPath, pluginSrcText);
      result = pluginBefore === null ? "created" : "updated";
    }
    files[OPENCODE_PLUGIN_FILE] = pluginEdited ? existingState?.files?.[OPENCODE_PLUGIN_FILE] ?? null : sha256(readText(pluginPath) ?? pluginSrcText);
    return { hooks: { path: OPENCODE_PLUGIN_DIR, result }, sandbox: null, files };
  }

  const sandboxRel = SANDBOX_FILES[tool];
  const sandboxPath = join(root, sandboxRel);
  const before = readText(sandboxPath);
  const edited = wasEditedByHand(before, existingState?.files?.[sandboxRel]);
  let sandbox;
  let hooks;
  if (tool === "claude") {
    // Los hooks y el sandbox de Claude comparten .claude/settings.json y un solo hash.
    const mergedHooks = mergeClaudeHooks(before);
    const merged = mergeClaudeSandbox(mergedHooks.text);
    if (edited) warnings.push(conservedWarning(sandboxRel));
    else writeAtomic(sandboxPath, merged.text);
    sandbox = edited ? { ...merged, added: [], result: "conserved" } : merged;
    hooks = { path: sandboxRel, result: edited ? "conserved" : mergedHooks.result };
    files[sandboxRel] = edited ? existingState?.files?.[sandboxRel] ?? null : sha256(merged.text);
  } else {
    const merged = tool === "cursor" ? mergeCursorSandbox(before) : mergeCodexSandbox(before);
    if (edited) warnings.push(conservedWarning(sandboxRel));
    else writeAtomic(sandboxPath, merged.text);
    sandbox = edited ? { ...merged, added: [], result: "conserved" } : merged;
    files[sandboxRel] = edited ? existingState?.files?.[sandboxRel] ?? null : sha256(merged.text);
    const hookRel = HOOK_FILES[tool];
    hooks = writeManagedJson(join(root, hookRel), tool === "cursor" ? buildCursorHooks() : buildCodexHooks(), existingState?.files?.[hookRel]);
    if (hooks.warning) warnings.push(hooks.warning);
    files[hookRel] = hooks.hash ?? existingState?.files?.[hookRel] ?? null;
  }
  return { hooks, sandbox: { path: sandboxRel, result: sandbox.result, added: sandbox.added }, files };
}

// Quita el adaptador de una herramienta y lo que esta skill añadió a su sandbox. Conserva lo editado a mano.
function unregisterTool(root, tool, state, warnings, { sandboxEntries } = {}) {
  if (tool === "opencode") {
    const pluginPath = join(root, OPENCODE_PLUGIN_DIR);
    if (!existsSync(pluginPath)) return { hooks: { path: OPENCODE_PLUGIN_DIR, result: "missing" }, sandbox: null };
    rmSync(pluginPath, { recursive: true, force: true });
    return { hooks: { path: OPENCODE_PLUGIN_DIR, result: "removed" }, sandbox: null };
  }
  const sandboxRel = SANDBOX_FILES[tool];
  const sandboxPath = join(root, sandboxRel);
  const text = readText(sandboxPath);
  const edited = wasEditedByHand(text, state?.files?.[sandboxRel]);
  const entries = sandboxEntries ?? state?.sandbox?.[tool] ?? SANDBOX_ENTRIES[tool];
  if (tool === "claude") {
    if (edited) {
      warnings.push(conservedWarning(sandboxRel));
      return { hooks: { result: "conserved" }, sandbox: { path: sandboxRel, result: "conserved" } };
    }
    const removed = removeClaudeHooks(text);
    if (removed.text === null) return { hooks: removed, sandbox: { result: "missing" } };
    const reverted = revertClaudeSandbox(removed.text, entries);
    writeAtomic(sandboxPath, reverted.text);
    return { hooks: removed, sandbox: reverted };
  }
  let sandbox;
  if (edited) {
    sandbox = { path: sandboxRel, result: "conserved", warning: conservedWarning(sandboxRel) };
    warnings.push(sandbox.warning);
  } else {
    sandbox = tool === "cursor" ? revertCursorSandbox(text, entries) : revertCodexSandbox(text, entries);
    if (sandbox.text !== null && sandbox.text !== undefined) writeAtomic(sandboxPath, sandbox.text);
  }
  const hooks = removeManagedFile(join(root, HOOK_FILES[tool]), state?.files?.[HOOK_FILES[tool]]);
  if (hooks.warning) warnings.push(hooks.warning);
  return { hooks, sandbox };
}

export async function apply({ root, tool, run = tryRun, random = randomBytes, skipDocker = false }) {
  requireTool(tool, "apply");
  const warnings = [];
  const notes = [
    `Retención documentada de trazas locales: ${RETENTION_DAYS} días. reset --drop-data borra los datos de inmediato.`,
    "El envío de telemetría queda condicionado a LANGFUSE_HOST en el .env; sin ella los hooks no envían.",
    `Solo se registra el adaptador de ${tool}; los de otras herramientas que esta skill dejó antes se quitan.`,
    ...executablesApproveNotes(readText(join(root, "apm.yml"))),
  ];

  let docker = { ok: true, detail: "omitido (--skip-docker)" };
  if (!skipDocker) {
    docker = await checkDocker(run);
    if (!docker.ok) throw new SetupLangfuseError(`${docker.detail} No se ha escrito nada.`, 3);
  }

  const existingState = loadState(root);
  const hasComposeEnv = existsSync(join(root, LANGFUSE_DIR, ".env"));
  const secrets = hasComposeEnv ? null : generateSecrets(random);

  // Si ya hay claves en .env, las reutiliza.
  const envExisting = parseEnv(readText(join(root, ".env")) ?? "");
  const composeEnv = hasComposeEnv ? parseEnv(readText(join(root, LANGFUSE_DIR, ".env")) ?? "") : {};
  const publicKey =
    envExisting.LANGFUSE_PUBLIC_KEY ||
    secrets?._publicKey ||
    composeEnv.LANGFUSE_INIT_PROJECT_PUBLIC_KEY ||
    existingState?.publicKey;
  const secretKey =
    envExisting.LANGFUSE_SECRET_KEY ||
    secrets?._secretKey ||
    composeEnv.LANGFUSE_INIT_PROJECT_SECRET_KEY ||
    existingState?.secretKey;
  if (!publicKey || !secretKey) throw new SetupLangfuseError("No se pudieron determinar LANGFUSE_PUBLIC_KEY / LANGFUSE_SECRET_KEY.", 3);

  if (secrets) {
    writeComposeFiles(root, Object.fromEntries(Object.entries(secrets).filter(([k]) => !k.startsWith("_"))));
  } else {
    ensureLangfuseDir(root);
    ensureComposeTemplate(root);
  }

  // .env del proyecto
  const envPath = join(root, ".env");
  const envBefore = readText(envPath);
  const optionalJudgeKeys = Object.fromEntries(
    ["LANGFUSE_JUDGE_BASE_URL", "LANGFUSE_JUDGE_API_KEY", "LANGFUSE_JUDGE_MODEL"]
      .filter((key) => envExisting[key])
      .map((key) => [key, envExisting[key]]),
  );
  const envNext = upsertEnvKeys(envBefore, {
    LANGFUSE_HOST: envExisting.LANGFUSE_HOST || LANGFUSE_HOST_DEFAULT,
    LANGFUSE_PUBLIC_KEY: publicKey,
    LANGFUSE_SECRET_KEY: secretKey,
    ...optionalJudgeKeys,
  });
  writeAtomic(envPath, envNext);
  const envResult = envBefore === null ? "created" : envBefore === envNext ? "unchanged" : "updated";

  // .env.example
  const examplePath = join(root, ".env.example");
  const example = ensureEnvExample(readText(examplePath));
  writeAtomic(examplePath, example.text);

  // Un solo adaptador: el de la herramienta pedida. Los de las otras que registró esta skill se quitan,
  // para que una herramienta que importa hooks de otra (Cursor lee .claude/) no duplique eventos.
  const hooks = {};
  const sandbox = {};
  const files = { ...(existingState?.files ?? {}) };
  const sandboxState = { ...(existingState?.sandbox ?? {}) };
  const presence = await hooksPresence(root, { opencode: { testSend: false } });
  for (const other of LANGFUSE_TOOLS.filter((t) => t !== tool)) {
    if (!presence[other]?.registered) {
      hooks[other] = { result: "missing" };
      continue;
    }
    const removed = unregisterTool(root, other, existingState, warnings, { sandboxEntries: existingState?.sandbox?.[other] ?? [] });
    hooks[other] = removed.hooks;
    if (removed.sandbox) sandbox[other] = removed.sandbox;
    delete sandboxState[other];
    for (const rel of [SANDBOX_FILES[other], HOOK_FILES[other], other === "opencode" ? OPENCODE_PLUGIN_FILE : null].filter(Boolean)) {
      if (removed.hooks?.result !== "conserved") delete files[rel];
    }
  }
  const registered = registerTool(root, tool, existingState, warnings);
  hooks[tool] = registered.hooks;
  if (registered.sandbox) {
    sandbox[tool] = registered.sandbox;
    sandboxState[tool] = registered.sandbox.added.length ? registered.sandbox.added : existingState?.sandbox?.[tool] ?? SANDBOX_ENTRIES[tool];
  }
  Object.assign(files, registered.files);

  saveState(root, {
    version: 2,
    tool,
    retentionDays: RETENTION_DAYS,
    publicKey,
    secretKey,
    secretsPreserved: true,
    sandbox: sandboxState,
    files,
  });

  let compose = { result: "skipped", detail: "Docker omitido" };
  if (!skipDocker) {
    compose = await composeUp(root, run);
  }

  return {
    tool,
    docker,
    compose,
    langfuseDir: LANGFUSE_DIR,
    env: { path: ".env", result: envResult, keysPresent: langfuseEnvPresence(envNext) },
    envExample: { path: ".env.example", result: example.result },
    sandbox,
    hooks,
    retentionDays: RETENTION_DAYS,
    warnings,
    notes,
  };
}

export async function reset({ root, tool = null, dropData = false, run = tryRun, skipDocker = false }) {
  if (tool) requireTool(tool, "reset");
  const warnings = [];
  const state = loadState(root);
  const tools = tool ? [tool] : LANGFUSE_TOOLS;
  const hooks = {};
  const sandbox = {};
  for (const t of tools) {
    const removed = unregisterTool(root, t, state, warnings);
    hooks[t] = removed.hooks;
    if (removed.sandbox) sandbox[t] = removed.sandbox;
  }

  // Con --tool solo se quita ese adaptador: las claves, el compose y los datos siguen.
  if (tool) {
    if (state) {
      const next = { ...state, sandbox: { ...(state.sandbox ?? {}) }, files: { ...(state.files ?? {}) } };
      delete next.sandbox[tool];
      saveState(root, next);
    }
    return { tool, hooks, sandbox, env: { removed: [] }, compose: { result: "skipped" }, data: { dropped: false }, warnings };
  }

  const envPath = join(root, ".env");
  const envRemoved = removeEnvKeys(readText(envPath), PROJECT_ENV_KEYS);
  if (envRemoved.text !== null) writeAtomic(envPath, envRemoved.text);

  let compose = { result: "skipped" };
  if (!skipDocker && existsSync(join(root, LANGFUSE_DIR, "docker-compose.yml"))) {
    compose = await composeDown(root, run, { volumes: dropData });
  }

  let data = { dropped: false };
  if (dropData) {
    rmSync(join(root, LANGFUSE_DIR), { recursive: true, force: true });
    data = { dropped: true, path: `${LANGFUSE_DIR}/` };
  } else if (state) {
    // Quita el estado de apply pero conserva datos/compose
    try {
      rmSync(join(root, LANGFUSE_DIR, STATE_FILE), { force: true });
    } catch {
      /* ignore */
    }
  }

  return {
    hooks,
    sandbox: {
      claude: sandbox.claude ?? { result: "missing" },
      cursor: sandbox.cursor ?? { result: "missing" },
      codex: sandbox.codex ?? { result: "missing" },
    },
    env: { removed: envRemoved.removed },
    compose,
    data,
    warnings,
  };
}

export async function run(argv) {
  const opts = parseArgs(argv);
  if (!["detect", "apply", "reset"].includes(opts.command)) throw new SetupLangfuseError(USAGE, 2);
  if (opts.dropData && opts.command !== "reset") {
    throw new SetupLangfuseError("--drop-data solo aplica con reset.", 2);
  }
  if (opts.command !== "reset") requireTool(opts.tool, opts.command);
  const root = await resolveRoot(opts);
  if (opts.command === "detect") return JSON.stringify(await detect({ root, tool: opts.tool }), null, 2);
  if (opts.command === "reset") {
    return JSON.stringify(await reset({ root, tool: opts.tool, dropData: opts.dropData, skipDocker: opts.skipDocker }), null, 2);
  }
  return JSON.stringify(await apply({ root, tool: opts.tool, skipDocker: opts.skipDocker }), null, 2);
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  run(process.argv.slice(2))
    .then((out) => console.log(out))
    .catch((e) => {
      console.error(e.message);
      process.exit(e instanceof SetupLangfuseError ? e.code : 1);
    });
}
