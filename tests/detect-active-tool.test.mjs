import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { test } from "node:test";
import {
  detectActiveTool,
  readGitWorkflowTool,
  toolFromSkillDir,
  toolFromHarnessEnv,
} from "../.apm/skills/configure-models/scripts/detect-active-tool.mjs";

test("GIT_WORKFLOW_TOOL manda y valida el valor", () => {
  const root = mkdtempSync(join(tmpdir(), "dw-tool-"));
  writeFileSync(join(root, ".env"), "GIT_WORKFLOW_TOOL=cursor\n");
  assert.equal(readGitWorkflowTool({ root, env: {} }), "cursor");
  assert.deepEqual(detectActiveTool({ root, env: { GIT_WORKFLOW_TOOL: "claude" } }), {
    tool: "claude",
    source: "GIT_WORKFLOW_TOOL",
  });
  assert.match(detectActiveTool({ root, env: { GIT_WORKFLOW_TOOL: "vim" } }).error, /no válido/);
});

test("skill-dir distingue claude y cursor", () => {
  assert.equal(toolFromSkillDir("/proj/.claude/skills/check-status"), "claude");
  assert.equal(toolFromSkillDir("C:\\proj\\.cursor\\skills\\foo"), "cursor");
  assert.equal(toolFromSkillDir("/proj/.agents/skills/x"), null);
});

test("env del harness: Cursor antes que Claude", () => {
  assert.equal(toolFromHarnessEnv({ CURSOR_VERSION: "2.0.0", CLAUDE_CODE_SSE_PORT: "9" }), "cursor");
  assert.equal(toolFromHarnessEnv({ CLAUDE_CODE_SSE_PORT: "9" }), "claude");
  assert.equal(toolFromHarnessEnv({ OPENCODE_LOG_LEVEL: "debug" }), "opencode");
});

test("una sola carpeta de agentes basta sin GIT_WORKFLOW_TOOL", () => {
  const root = mkdtempSync(join(tmpdir(), "dw-tool-"));
  mkdirSync(join(root, ".claude", "agents"), { recursive: true });
  assert.deepEqual(detectActiveTool({ root, env: {} }), { tool: "claude", source: "agents-dir" });
});

test("varias carpetas sin override usan opencode por defecto", () => {
  const root = mkdtempSync(join(tmpdir(), "dw-tool-"));
  mkdirSync(join(root, ".claude", "agents"), { recursive: true });
  mkdirSync(join(root, ".cursor", "agents"), { recursive: true });
  assert.deepEqual(detectActiveTool({ root, env: {} }), { tool: "opencode", source: "default" });
});

test("sin señal ninguna, el detector usa opencode por defecto", () => {
  const root = mkdtempSync(join(tmpdir(), "dw-tool-"));
  assert.deepEqual(detectActiveTool({ root, env: {} }), { tool: "opencode", source: "default" });
});