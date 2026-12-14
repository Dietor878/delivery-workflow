// Correlación de Langfuse: una traza por sesión del orquestador, un span por subagente con duration_ms,
// y el adaptador de Claude callado dentro de Cursor.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { agentSpanIdFor, correlate, rootSpanIdFor, traceIdFor } from "../.apm/skills/setup-langfuse/scripts/telemetry/correlation.mjs";
import { buildOtlpExport } from "../.apm/skills/setup-langfuse/scripts/telemetry/otlp.mjs";
import { sendTelemetry } from "../.apm/skills/setup-langfuse/scripts/telemetry/send.mjs";
import { handleClaude } from "../.apm/skills/setup-langfuse/scripts/telemetry/adapters/claude.mjs";
import { mapClaudePayload } from "../.apm/skills/setup-langfuse/scripts/telemetry/adapters/claude.mjs";
import { mapCursorPayload } from "../.apm/skills/setup-langfuse/scripts/telemetry/adapters/cursor.mjs";

function project() {
  return mkdtempSync(join(tmpdir(), "correlation-"));
}

function spanOf(body) {
  return body.resourceSpans[0].scopeSpans[0].spans[0];
}

function attrOf(span, key) {
  const a = span.attributes.find((x) => x.key === key);
  return a ? a.value.intValue ?? a.value.doubleValue ?? a.value.stringValue : undefined;
}

test("un traceId por sesión raíz", () => {
  const dir = project();
  const root = correlate({ tool: "claude", harnessEvent: "SessionStart", sessionId: "main" }, dir);
  const tool = correlate({ tool: "claude", harnessEvent: "PostToolUse", sessionId: "main", observationType: "TOOL" }, dir);
  const subA = correlate({ tool: "claude", harnessEvent: "SubagentStop", sessionId: "main", parentSpanKey: "a1", subagent: "code-tester" }, dir);
  const subB = correlate({ tool: "claude", harnessEvent: "SubagentStop", sessionId: "main", parentSpanKey: "a2", subagent: "code-developer" }, dir);
  for (const e of [root, tool, subA, subB]) assert.equal(e.traceId, traceIdFor("main"));
  assert.equal(root.spanId, rootSpanIdFor("main"));
  assert.equal(tool.parentSpanId, rootSpanIdFor("main"));
  assert.equal(subA.spanId, agentSpanIdFor("main", "a1"));
  assert.notEqual(subA.spanId, subB.spanId);
  assert.equal(subA.parentSpanId, rootSpanIdFor("main"));
  assert.match(subA.traceId, /^[0-9a-f]{32}$/);
  assert.match(subA.spanId, /^[0-9a-f]{16}$/);

  // Una sesión hija (opencode, Cursor) cae en la traza de su raíz, también en eventos posteriores sin padre.
  const child = correlate({ tool: "cursor", harnessEvent: "subagentStop", sessionId: "child", sessionParentId: "main", parentSpanKey: "child" }, dir);
  assert.equal(child.traceId, traceIdFor("main"));
  const later = correlate({ tool: "cursor", harnessEvent: "stop", sessionId: "child" }, dir);
  assert.equal(later.traceId, traceIdFor("main"));

  // Otra sesión, otra traza.
  assert.notEqual(correlate({ tool: "claude", harnessEvent: "Stop", sessionId: "otra" }, dir).traceId, traceIdFor("main"));
});

test("duration_ms del subagente", () => {
  const dir = project();
  const T = 1_700_000_000_000;
  const start = correlate({ tool: "claude", harnessEvent: "SubagentStart", sessionId: "s", parentSpanKey: "a1", subagent: "code-tester" }, dir, { now: T });
  assert.equal(start.skip, true, "el arranque no se envía: guarda la hora");
  const stop = correlate({ tool: "claude", harnessEvent: "SubagentStop", sessionId: "s", parentSpanKey: "a1", subagent: "code-tester" }, dir, { now: T + 90_000 });
  assert.equal(stop.durationMs, 90_000);
  assert.equal(stop.startTimeMs, T);

  const span = spanOf(buildOtlpExport({ ...stop, observationType: "AGENT" }));
  assert.equal(span.startTimeUnixNano, String(BigInt(T) * 1_000_000n));
  assert.equal(span.endTimeUnixNano, String(BigInt(T + 90_000) * 1_000_000n));
  assert.equal(span.traceId, traceIdFor("s"));
  assert.equal(Number(attrOf(span, "langfuse.observation.metadata.duration_ms")), 90_000);

  // Sin arranque registrado, la duración del harness fija el inicio hacia atrás.
  const fromHarness = spanOf(buildOtlpExport({ tool: "claude", durationMs: 5000, endTimeMs: T }));
  assert.equal(BigInt(fromHarness.endTimeUnixNano) - BigInt(fromHarness.startTimeUnixNano), 5000n * 1_000_000n);
});

test("sendTelemetry aplica la correlación y no envía el arranque", async () => {
  const dir = project();
  writeFileSync(join(dir, ".env"), "LANGFUSE_HOST=http://127.0.0.1:9\nLANGFUSE_PUBLIC_KEY=pk-lf-x\nLANGFUSE_SECRET_KEY=sk-lf-y\n");
  const bodies = [];
  const fetchImpl = async (_url, init) => {
    bodies.push(JSON.parse(init.body));
    return { ok: true, status: 200, text: async () => "" };
  };
  const start = await sendTelemetry({ tool: "claude", harnessEvent: "SubagentStart", sessionId: "s", parentSpanKey: "a1" }, { cwd: dir, fetchImpl });
  assert.equal(start.sent, false);
  assert.equal(bodies.length, 0);
  await sendTelemetry({ tool: "claude", harnessEvent: "SubagentStop", sessionId: "s", parentSpanKey: "a1", subagent: "code-tester" }, { cwd: dir, fetchImpl });
  await sendTelemetry({ tool: "claude", harnessEvent: "Stop", sessionId: "s" }, { cwd: dir, fetchImpl });
  assert.equal(bodies.length, 2);
  assert.equal(spanOf(bodies[0]).traceId, spanOf(bodies[1]).traceId);
});

test("el adaptador de Claude calla dentro de Cursor", async () => {
  const dir = project();
  writeFileSync(join(dir, ".env"), "LANGFUSE_HOST=http://127.0.0.1:9\nLANGFUSE_PUBLIC_KEY=pk-lf-x\nLANGFUSE_SECRET_KEY=sk-lf-y\n");
  let calls = 0;
  const fetchImpl = async () => {
    calls += 1;
    return { ok: true, status: 200, text: async () => "" };
  };
  const r = await handleClaude({ hook_event_name: "Stop", session_id: "s" }, { cwd: dir, fetchImpl, env: { CURSOR_VERSION: "3.0.0" } });
  assert.equal(r.sent, false);
  assert.match(r.reason, /Cursor/);
  assert.equal(calls, 0);
  const outside = await handleClaude({ hook_event_name: "Stop", session_id: "s" }, { cwd: dir, fetchImpl, env: {} });
  assert.equal(outside.sent, true);
});

test("los adaptadores dan la clave del subagente que usa la correlación", () => {
  assert.equal(mapClaudePayload({ hook_event_name: "SubagentStop", session_id: "s", agent_id: "a1", agent_type: "code-tester" }).parentSpanKey, "a1");
  assert.equal(mapCursorPayload({ hook_event_name: "subagentStart", conversation_id: "c", subagent_id: "sub", parent_conversation_id: "c" }).parentSpanKey, "sub");
});

test("handleClaude envía usage_details desde la transcripción cuando el hook no trae tokens", async () => {
  const dir = project();
  writeFileSync(join(dir, ".env"), "LANGFUSE_HOST=http://127.0.0.1:9\nLANGFUSE_PUBLIC_KEY=pk-lf-x\nLANGFUSE_SECRET_KEY=sk-lf-y\n");
  const assistantLine = JSON.stringify({
    message: {
      role: "assistant",
      usage: { input_tokens: 12, output_tokens: 3, cache_read_input_tokens: 1, cache_creation_input_tokens: 2 },
    },
  });
  const orchestratorTranscript = join(dir, "orchestrator.jsonl");
  const subagentTranscript = join(dir, "subagent.jsonl");
  writeFileSync(orchestratorTranscript, `${assistantLine}\n`);
  writeFileSync(subagentTranscript, `${assistantLine}\n`);

  const bodies = [];
  const fetchImpl = async (_url, init) => {
    bodies.push(JSON.parse(init.body));
    return { ok: true, status: 200, text: async () => "" };
  };

  const stop = await handleClaude(
    { hook_event_name: "Stop", session_id: "s", transcript_path: orchestratorTranscript },
    { cwd: dir, fetchImpl, env: {} },
  );
  assert.equal(stop.sent, true);
  assert.equal(bodies.length, 1);
  const stopUsage = JSON.parse(String(attrOf(spanOf(bodies[0]), "langfuse.observation.usage_details")));
  assert.equal(stopUsage.input, 12);
  assert.equal(stopUsage.output, 3);
  assert.equal(stopUsage.cache_read, 1);
  assert.equal(stopUsage.cache_write, 2);

  const subStop = await handleClaude(
    {
      hook_event_name: "SubagentStop",
      session_id: "s",
      agent_id: "a1",
      agent_type: "code-tester",
      agent_transcript_path: subagentTranscript,
    },
    { cwd: dir, fetchImpl, env: {} },
  );
  assert.equal(subStop.sent, true);
  assert.equal(bodies.length, 2);
  const subUsage = JSON.parse(String(attrOf(spanOf(bodies[1]), "langfuse.observation.usage_details")));
  assert.equal(subUsage.input, 12);
  assert.equal(subUsage.output, 3);
});
