// Los agentes del ciclo bloquean las herramientas integradas que no usan, para que Claude Code no cargue sus esquemas.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");

const CYCLE_AGENTS = ["concept-developer", "code-developer", "code-tester", "concept-tester"];
const BLOCKED = [
  "Task", "Agent", "Artifact", "ArtifactComments", "ArtifactData", "CronCreate", "CronDelete", "CronList",
  "DesignSync", "EnterWorktree", "ExitWorktree", "ListAgents", "Monitor", "NotebookEdit", "PushNotification",
  "RemoteTrigger", "ReportFindings", "ScheduleWakeup", "SendMessage", "TaskStop", "Workflow", "EnterPlanMode",
  "ExitPlanMode",
];
// Las que usan en el ciclo: no pueden quedar bloqueadas.
const USED = ["Bash", "Read", "Edit", "Write", "Grep", "Glob", "WebFetch", "WebSearch", "Skill", "ToolSearch"];

const frontmatter = (agent) => {
  const text = readFileSync(join(root, ".apm/agents", `${agent}.agent.md`), "utf8").replace(/\r\n/g, "\n");
  return text.split("\n---\n")[0];
};
const disallowed = (agent) => {
  const line = frontmatter(agent).split("\n").find((l) => l.startsWith("disallowedTools:"));
  return line ? line.slice("disallowedTools:".length).split(",").map((t) => t.trim()).filter(Boolean) : null;
};

for (const agent of CYCLE_AGENTS) {
  test(`${agent}_bloquea_las_herramientas_integradas_que_no_usa`, () => {
    const tools = disallowed(agent);
    assert.ok(tools, `${agent} debe llevar disallowedTools en el frontmatter`);
    assert.deepEqual([...tools].sort(), [...BLOCKED].sort());
  });

  test(`${agent}_no_bloquea_herramientas_que_usa_ni_mcp`, () => {
    const tools = disallowed(agent) ?? [];
    for (const t of USED) assert.ok(!tools.includes(t), `${agent} no debe bloquear ${t}`);
    assert.ok(!tools.some((t) => t.startsWith("mcp__")), `${agent} no debe bloquear MCP`);
  });
}
