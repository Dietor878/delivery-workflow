// Telemetría común + adaptadores (TASK-05): parseo, enmascarado, cola, metadatos, exit 0.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";
import {
  QUEUE_DIR,
  listQueued,
  maskSecrets,
  normalizeEvent,
  parseAssignment,
  resolvePackageVersion,
  sendTelemetry,
} from "../.apm/skills/setup-langfuse/scripts/telemetry/send.mjs";
import {
  enrichClaudeUsageFromTranscript,
  mapClaudePayload,
} from "../.apm/skills/setup-langfuse/scripts/telemetry/adapters/claude.mjs";
import {
  readTranscriptUsageDelta,
  usageFromTranscriptLine,
} from "../.apm/skills/setup-langfuse/scripts/telemetry/claude-transcript-usage.mjs";
import { mapCursorPayload, stdoutForCursor, handleCursor } from "../.apm/skills/setup-langfuse/scripts/telemetry/adapters/cursor.mjs";
import { mapCodexPayload, stdoutForCodex } from "../.apm/skills/setup-langfuse/scripts/telemetry/adapters/codex.mjs";
import { executablesApproveNotes } from "../.apm/skills/setup-langfuse/scripts/setup-langfuse.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const TELEMETRY = join(root, ".apm/skills/setup-langfuse/scripts/telemetry");

function project() {
  return mkdtempSync(join(tmpdir(), "telemetry-"));
}

function writeEnv(dir, values) {
  const lines = Object.entries(values).map(([k, v]) => `${k}=${v}`);
  writeFileSync(join(dir, ".env"), `${lines.join("\n")}\n`);
}

function assignmentFixture() {
  return [
    "Issue: 206",
    "Huella: e1f0536c4c624727",
    "Ronda: 5",
    "Task: TASK-05",
    "",
    "Implementa la task.",
  ].join("\n");
}

test("parsea el formato fijo Issue/Huella/Ronda/Task", () => {
  const parsed = parseAssignment(assignmentFixture());
  assert.equal(parsed.issue, "206");
  assert.equal(parsed.huella, "e1f0536c4c624727");
  assert.equal(parsed.roundOrClose, "ronda 5");
  assert.equal(parsed.task, "TASK-05");
  assert.equal(parsed.parsed, true);

  const cierre = parseAssignment("Issue: 1\nHuella: abc\nRonda: cierre\nTask: -\n");
  assert.equal(cierre.roundOrClose, "cierre");
  assert.equal(cierre.task, null);
  assert.equal(cierre.parsed, true);

  assert.equal(parseAssignment("hola sin encargo").parsed, false);
});

test("enmascara ghp_, github_pat_ y valores del .env", () => {
  const env = "GITHUB_TOKEN=supersecretvalue99\nLANGFUSE_SECRET_KEY=sk-lf-abcdefghijklmnop\n";
  const text = maskSecrets(
    "token ghp_abcdefghijklmnopqrstuvwx y pat github_pat_abcdefghijklmnopqrstuv y secret supersecretvalue99 fin",
    env,
  );
  assert.match(text, /\[REDACTED\]/);
  assert.doesNotMatch(text, /ghp_abcdefghijklmnopqrstuvwx/);
  assert.doesNotMatch(text, /github_pat_abcdefghijklmnopqrstuv/);
  assert.doesNotMatch(text, /supersecretvalue99/);
});

test("sin LANGFUSE_HOST no envía y no encola", async () => {
  const dir = project();
  writeFileSync(join(dir, ".env"), "FOO=bar\n");
  const r = await sendTelemetry({ tool: "claude", harnessEvent: "Stop" }, { cwd: dir });
  assert.equal(r.sent, false);
  assert.equal(r.reason, "LANGFUSE_HOST ausente");
  assert.equal(listQueued(dir).length, 0);
});

test("envio_fallido_encola_y_sale_0", async () => {
  const dir = project();
  writeEnv(dir, {
    LANGFUSE_HOST: "http://127.0.0.1:3999",
    LANGFUSE_PUBLIC_KEY: "pk-lf-test",
    LANGFUSE_SECRET_KEY: "sk-lf-testsecret",
  });
  writeFileSync(join(dir, "apm.yml"), 'name: delivery-workflow\nversion: "2.3.1"\n');

  const fetchImpl = async () => ({ ok: false, status: 503, text: async () => "down" });
  const r = await sendTelemetry(
    {
      tool: "claude",
      harnessEvent: "SubagentStop",
      promptText: assignmentFixture(),
      subagent: "code-developer",
      model: "test-model",
      inputTokens: 10,
      outputTokens: 4,
    },
    { cwd: dir, fetchImpl },
  );
  assert.equal(r.sent, false);
  assert.equal(r.queued, true);
  assert.ok(existsSync(join(dir, QUEUE_DIR)));
  assert.ok(listQueued(dir).length >= 1);

  const adapter = join(TELEMETRY, "adapters/claude.mjs");
  const run = spawnSync(process.execPath, [adapter], {
    input: JSON.stringify({ hook_event_name: "Stop" }),
    encoding: "utf8",
    cwd: dir,
  });
  assert.equal(run.status, 0);
});

test("payload_incluye_metadatos_requeridos", async () => {
  const dir = project();
  writeEnv(dir, {
    LANGFUSE_HOST: "http://127.0.0.1:3000",
    LANGFUSE_PUBLIC_KEY: "pk-lf-test",
    LANGFUSE_SECRET_KEY: "sk-lf-testsecret99",
  });
  writeFileSync(
    join(dir, "apm.lock.yaml"),
    [
      "lockfile_version: '1'",
      "dependencies:",
      "- repo_url: venturars/delivery-workflow",
      "  name: delivery-workflow",
      "  version: 2.3.1",
      "",
    ].join("\n"),
  );

  let posted = null;
  const fetchImpl = async (_url, init) => {
    posted = JSON.parse(init.body);
    return { ok: true, status: 200, text: async () => "" };
  };

  const r = await sendTelemetry(
    {
      tool: "codex",
      harnessEvent: "PostModelRequest",
      promptText: assignmentFixture(),
      subagent: "code-developer",
      model: "gpt-test",
      inputTokens: 11,
      outputTokens: 7,
    },
    { cwd: dir, fetchImpl },
  );

  assert.equal(r.sent, true);
  assert.equal(r.metadata.packageVersion, "2.3.1");
  assert.equal(r.metadata.tool, "codex");
  assert.equal(r.metadata.issue, "206");
  assert.equal(r.metadata.roundOrClose, "ronda 5");
  assert.equal(r.metadata.task, "TASK-05");
  assert.equal(r.metadata.subagent, "code-developer");
  assert.deepEqual(r.metadata.models, ["gpt-test"]);
  assert.equal(r.metadata.inputTokens, 11);
  assert.equal(r.metadata.outputTokens, 7);

  const span = posted.resourceSpans[0].scopeSpans[0].spans[0];
  const keys = span.attributes.map((a) => a.key);
  assert.ok(keys.includes("langfuse.observation.metadata.packageVersion"));
  assert.ok(keys.includes("langfuse.observation.metadata.tool"));
  assert.ok(keys.includes("gen_ai.request.model"));
});

test("versión desde apm.yml si no hay lock", () => {
  const dir = project();
  writeFileSync(join(dir, "apm.yml"), 'name: delivery-workflow\nversion: "9.8.7"\n');
  assert.equal(resolvePackageVersion(dir), "9.8.7");
});

test("Cursor deja tokens null y responde allow en subagentStart", async () => {
  const mapped = mapCursorPayload({
    hook_event_name: "subagentStop",
    subagent_type: "explore",
    model: "cursor-model",
  });
  assert.equal(mapped.inputTokens, null);
  assert.equal(mapped.outputTokens, null);
  assert.match(stdoutForCursor("subagentStart"), /"permission":"allow"/);

  const dir = project();
  const r = await handleCursor(
    { hook_event_name: "stop", model: "m" },
    { cwd: dir, skipState: true },
  );
  assert.equal(r.sent, false);
  assert.equal(r.reason, "LANGFUSE_HOST ausente");
});

test("Claude no inventa tokens en async_launched; Codex agrega PostModelRequest", () => {
  const asyncMap = mapClaudePayload({
    hook_event_name: "PostToolUse",
    tool_response: { status: "async_launched", usage: { input_tokens: 9, output_tokens: 2 } },
  });
  assert.equal(asyncMap.inputTokens, null);
  assert.equal(asyncMap.outputTokens, null);

  const done = mapClaudePayload({
    hook_event_name: "PostToolUse",
    tool_response: {
      status: "completed",
      usage: { input_tokens: 3, output_tokens: 5 },
      resolvedModel: "claude-x",
    },
  });
  assert.equal(done.inputTokens, 3);
  assert.equal(done.outputTokens, 5);

  const post = mapCodexPayload({
    hook_event_name: "PostModelRequest",
    model: "codex-m",
    agent_id: "a1",
    token_usage: { input_tokens: 2, output_tokens: 8 },
  });
  assert.equal(post.inputTokens, 2);
  assert.equal(post.outputTokens, 8);
  assert.equal(stdoutForCodex("SubagentStop"), "{}\n");
});

test("Claude lee tokens nuevos de la transcripción cuando el hook no los trae", () => {
  const dir = project();
  const line = JSON.stringify({
    message: {
      role: "assistant",
      usage: { input_tokens: 10, output_tokens: 4, cache_read_input_tokens: 2, cache_creation_input_tokens: 3 },
    },
  });
  const path = join(dir, "session.jsonl");
  writeFileSync(path, `${line}\n`, "utf8");

  const mapped = mapClaudePayload({ hook_event_name: "Stop", session_id: "s1" });
  const enriched = enrichClaudeUsageFromTranscript(mapped, { transcript_path: path }, dir);
  assert.equal(enriched.inputTokens, 10);
  assert.equal(enriched.outputTokens, 4);
  assert.equal(enriched.cacheReadTokens, 2);
  assert.equal(enriched.cacheWriteTokens, 3);

  writeFileSync(path, `${line}\n${line}\n`, "utf8");
  const second = enrichClaudeUsageFromTranscript(mapped, { transcript_path: path }, dir);
  assert.equal(second.inputTokens, 10, "solo la línea nueva desde el offset");

  const hookUsage = enrichClaudeUsageFromTranscript(
    mapClaudePayload({
      hook_event_name: "PostToolUse",
      tool_response: { status: "completed", usage: { input_tokens: 1, output_tokens: 2 } },
    }),
    { transcript_path: path },
    dir,
  );
  assert.equal(hookUsage.inputTokens, 1, "no sustituye usage del hook en primer plano");
});

test("Claude transcript: sin fichero legible no escribe tokens", () => {
  const dir = project();
  const mapped = mapClaudePayload({ hook_event_name: "SubagentStop", session_id: "s" });
  const enriched = enrichClaudeUsageFromTranscript(mapped, { agent_transcript_path: join(dir, "missing.jsonl") }, dir);
  assert.equal(enriched.inputTokens, null);
  assert.equal(usageFromTranscriptLine("{not json"), null);
  assert.equal(readTranscriptUsageDelta(null, dir).usage, null);
});

test("normalizeEvent rellena metadatos desde el encargo", () => {
  const event = normalizeEvent({
    tool: "opencode",
    harnessEvent: "session.inbox.enqueued",
    promptText: assignmentFixture(),
    subagent: "code-tester",
    packageVersion: "1.0.0",
  });
  assert.equal(event.issue, "206");
  assert.equal(event.task, "TASK-05");
  assert.equal(event.roundOrClose, "ronda 5");
});

test("executablesApproveNotes menciona apm approve si hay bloque executables", () => {
  const soft = executablesApproveNotes("name: x\n");
  assert.ok(soft.some((n) => /apm approve/i.test(n)));

  const hard = executablesApproveNotes("name: x\nexecutables:\n  allow: {}\n");
  assert.ok(hard.some((n) => /apm approve venturars\/delivery-workflow/.test(n)));
});

test("adaptadores y send.mjs ya no son stubs", () => {
  for (const rel of ["send.mjs", "adapters/claude.mjs", "adapters/cursor.mjs", "adapters/codex.mjs"]) {
    const text = readFileSync(join(TELEMETRY, rel), "utf8");
    assert.doesNotMatch(text, /Stub \(TASK-05\)|telemetría pendiente \(TASK-05\)/);
  }
  const plugin = readFileSync(join(root, ".apm/skills/setup-langfuse/assets/opencode-plugin/index.ts"), "utf8");
  assert.match(plugin, /delivery-workflow\.langfuse/);
  assert.match(plugin, /parentID/);
  assert.doesNotMatch(plugin, /Stub plugin OpenCode \(TASK-05\)/);
});

test("CLI de adaptadores sale 0 sin host", () => {
  const dir = project();
  for (const name of ["claude.mjs", "cursor.mjs", "codex.mjs"]) {
    const run = spawnSync(process.execPath, [join(TELEMETRY, "adapters", name)], {
      cwd: dir,
      input: JSON.stringify({ hook_event_name: name.startsWith("c") && name.includes("cursor") ? "stop" : "Stop" }),
      encoding: "utf8",
    });
    assert.equal(run.status, 0, name);
  }
});
