// configure-models escribe `disallowedTools` solo en los agentes del ciclo de Claude Code, para que no cargue los
// esquemas de las herramientas integradas que no usan. opencode, Cursor y Codex no reciben la línea.
import { test } from "node:test";
import assert from "node:assert/strict";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, readdirSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  applyToFiles,
  disallowedToolsFor,
  loadProfiles,
  run,
  setDisallowedToolsMd,
} from "../.apm/skills/configure-models/scripts/configure-models.mjs";

const AGENTS = new URL("../.apm/agents/", import.meta.url).pathname;
const profiles = loadProfiles();
const CYCLE_AGENTS = ["concept-developer", "code-developer", "code-tester", "concept-tester"];
const BLOCKED = [
  "Task", "Agent", "Artifact", "ArtifactComments", "ArtifactData", "CronCreate", "CronDelete", "CronList",
  "DesignSync", "EnterWorktree", "ExitWorktree", "ListAgents", "Monitor", "NotebookEdit", "PushNotification",
  "RemoteTrigger", "ReportFindings", "ScheduleWakeup", "SendMessage", "TaskStop", "Workflow", "EnterPlanMode",
  "ExitPlanMode",
];
// Las que usan en el ciclo: no pueden quedar bloqueadas.
const USED = ["Bash", "Read", "Edit", "Write", "Grep", "Glob", "WebFetch", "WebSearch", "Skill", "ToolSearch"];

const frontmatter = (text) => text.replace(/\r\n/g, "\n").split("\n---\n")[0];
const disallowedLines = (text) => frontmatter(text).split("\n").filter((l) => l.startsWith("disallowedTools:"));
const listed = (text) => disallowedLines(text)[0]?.slice("disallowedTools:".length).split(",").map((t) => t.trim()) ?? null;

// Proyecto con los agentes del paquete copiados a la carpeta de la herramienta.
function project(tool) {
  const root = mkdtempSync(join(tmpdir(), "cm-dt-"));
  const dir = join(root, profiles.tools[tool].agentsDir);
  mkdirSync(dir, { recursive: true });
  for (const f of readdirSync(AGENTS)) copyFileSync(join(AGENTS, f), join(dir, f.replace(".agent.md", ".md")));
  return root;
}
const read = (root, tool, agent) => readFileSync(join(root, profiles.tools[tool].agentsDir, `${agent}.md`), "utf8");
const noModels = Object.fromEntries(Object.keys(profiles.agents).map((a) => [a, null]));

test("la lista de claude bloquea las 23 herramientas y ninguna que el ciclo usa ni un MCP", () => {
  const config = profiles.tools.claude.disallowedTools;
  assert.deepEqual([...config.agents].sort(), [...CYCLE_AGENTS].sort());
  assert.deepEqual([...config.tools].sort(), [...BLOCKED].sort());
  for (const t of USED) assert.ok(!config.tools.includes(t), `no debe bloquear ${t}`);
  assert.ok(!config.tools.some((t) => t.startsWith("mcp__")), "no debe bloquear MCP");
});

test("los agentes del paquete no llevan disallowedTools: opencode reenviaría el campo al proveedor", () => {
  for (const f of readdirSync(AGENTS)) assert.deepEqual(disallowedLines(readFileSync(join(AGENTS, f), "utf8")), [], f);
});

test("apply en claude escribe la línea en los cuatro agentes del ciclo y en ninguno más", () => {
  const root = project("claude");
  applyToFiles({ profiles, root, tool: "claude", choices: noModels, restrict: true });
  for (const agent of Object.keys(profiles.agents)) {
    const tools = listed(read(root, "claude", agent));
    if (CYCLE_AGENTS.includes(agent)) assert.deepEqual(tools, profiles.tools.claude.disallowedTools.tools, agent);
    else assert.equal(tools, null, agent);
  }
});

test("apply dos veces deja una sola línea y los archivos iguales", () => {
  const root = project("claude");
  applyToFiles({ profiles, root, tool: "claude", choices: noModels, restrict: true });
  const first = CYCLE_AGENTS.map((a) => read(root, "claude", a));
  const again = applyToFiles({ profiles, root, tool: "claude", choices: noModels, restrict: true });
  assert.ok(again.every((f) => f.result === "igual"));
  CYCLE_AGENTS.forEach((a, i) => {
    assert.equal(read(root, "claude", a), first[i]);
    assert.equal(disallowedLines(first[i]).length, 1, a);
  });
});

for (const tool of ["opencode", "cursor", "codex"]) {
  test(`apply en ${tool} no escribe disallowedTools`, () => {
    for (const agent of Object.keys(profiles.agents)) assert.equal(disallowedToolsFor(profiles, tool, agent), null, agent);
    if (profiles.tools[tool].extension !== "md") return;
    const root = project(tool);
    applyToFiles({ profiles, root, tool, choices: noModels, strip: true, restrict: true });
    for (const agent of Object.keys(profiles.agents)) assert.deepEqual(disallowedLines(read(root, tool, agent)), [], agent);
  });
}

test("apply con la orden escribe la línea y reset la quita", async () => {
  const root = project("claude");
  execFileSync("git", ["init", "-q"], { cwd: root });
  const original = read(root, "claude", "code-tester");
  const exec = async (args) => JSON.parse(await run([...args, "--target", "claude", "--root", root], { run: async () => ({ status: "missing", stdout: "" }) }));
  await exec(["apply"]);
  assert.equal(disallowedLines(read(root, "claude", "code-tester")).length, 1);
  await exec(["reset"]);
  assert.equal(read(root, "claude", "code-tester"), original);
});

test("setDisallowedToolsMd pone la línea antes del cierre y con null la quita", () => {
  const text = "---\nname: x\nskills:\n  - a\n---\n# Cuerpo\ndisallowedTools: no es del frontmatter\n";
  const set = setDisallowedToolsMd(text, ["Task", "Agent"]);
  assert.equal(set, "---\nname: x\nskills:\n  - a\ndisallowedTools: Task, Agent\n---\n# Cuerpo\ndisallowedTools: no es del frontmatter\n");
  assert.equal(setDisallowedToolsMd(set, ["Task", "Agent"]), set);
  assert.equal(setDisallowedToolsMd(set, null), text);
});
