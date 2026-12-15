#!/usr/bin/env node
// Detecta la herramienta activa (opencode, claude, cursor, codex) para check-status y status de modelos.
import { existsSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

export const TOOL_IDS = ["opencode", "claude", "cursor", "codex"];

export const DEFAULT_TOOL = "opencode";

const AGENTS_DIRS = {
  opencode: ".opencode/agents",
  claude: ".claude/agents",
  cursor: ".cursor/agents",
  codex: ".codex/agents",
};

function envValue(text, name) {
  const re = new RegExp(`^[\\s]*(export[\\s]+)?${name}[\\s]*=`);
  const line = text.split("\n").map((l) => l.replace(/\r$/, "")).find((l) => re.test(l)) ?? "";
  let value = line.includes("=") ? line.slice(line.indexOf("=") + 1) : "";
  value = value.trim();
  if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
    value = value.slice(1, -1);
  } else {
    value = value.replace(/\s+#.*$/, "");
  }
  return value.trim();
}

export function readGitWorkflowTool({ root, env = process.env }) {
  const raw = env.GIT_WORKFLOW_TOOL?.trim();
  if (raw) return raw.toLowerCase();
  const file = join(root, ".env");
  if (!existsSync(file)) return null;
  return envValue(readFileSync(file, "utf8"), "GIT_WORKFLOW_TOOL").toLowerCase() || null;
}

function normalizePath(p) {
  return String(p ?? "")
    .replace(/\\/g, "/")
    .toLowerCase();
}

export function toolFromSkillDir(skillDir) {
  const n = normalizePath(skillDir);
  if (!n) return null;
  if (n.includes("/.claude/skills")) return "claude";
  if (n.includes("/.cursor/skills")) return "cursor";
  if (n.includes("/.codex/skills")) return "codex";
  if (n.includes("/.opencode/skills")) return "opencode";
  if (n.includes("/.agents/skills")) return null;
  return null;
}

export function toolFromHarnessEnv(env = process.env) {
  if (env.CURSOR_VERSION?.trim() || env.CURSOR_TRACE_ID?.trim()) return "cursor";
  if (Object.keys(env).some((k) => k.startsWith("OPENCODE_") && env[k]?.trim())) return "opencode";
  if (env.CODEX_SANDBOX_NETWORK_ACCESS_MODE?.trim() || env.CODEX_THREAD_ID?.trim()) return "codex";
  if (
    env.CLAUDE_CODE_ENTRYPOINT?.trim() ||
    env.CLAUDE_CODE_GIT_BASH?.trim() ||
    env.CLAUDE_CODE_SSE_PORT?.trim()
  ) {
    return "claude";
  }
  return null;
}

export function detectActiveTool({ root, env = process.env, skillDir = env.GIT_WORKFLOW_SKILL_DIR } = {}) {
  const repo = resolve(root ?? process.cwd());

  const declared = readGitWorkflowTool({ root: repo, env });
  if (declared) {
    if (!TOOL_IDS.includes(declared)) {
      return {
        error: `GIT_WORKFLOW_TOOL no válido: «${declared}». Usa opencode, claude, cursor o codex.`,
      };
    }
    return { tool: declared, source: "GIT_WORKFLOW_TOOL" };
  }

  const fromSkill = toolFromSkillDir(skillDir);
  if (fromSkill) return { tool: fromSkill, source: "skill-dir" };

  const fromEnv = toolFromHarnessEnv(env);
  if (fromEnv) return { tool: fromEnv, source: "env" };

  const present = TOOL_IDS.filter((t) => existsSync(join(repo, AGENTS_DIRS[t])));
  if (present.length === 1) return { tool: present[0], source: "agents-dir" };

  return { tool: DEFAULT_TOOL, source: "default" };
}

export function agentsDirFor(tool) {
  return AGENTS_DIRS[tool] ?? null;
}

function parseCli(argv) {
  const opts = { root: process.cwd(), json: false, skillDir: process.env.GIT_WORKFLOW_SKILL_DIR };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--root") opts.root = argv[++i];
    else if (a === "--skill-dir") opts.skillDir = argv[++i];
    else if (a === "--json") opts.json = true;
    else if (a === "--help" || a === "-h") {
      console.log("Uso: detect-active-tool.mjs [--root RUTA] [--skill-dir RUTA] [--json]");
      process.exit(0);
    } else throw new Error(`Argumento desconocido: ${a}`);
  }
  return opts;
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  try {
    const opts = parseCli(process.argv.slice(2));
    const result = detectActiveTool({ root: opts.root, skillDir: opts.skillDir });
    if (result.error) {
      if (opts.json) console.log(JSON.stringify(result));
      else console.error(result.error);
      process.exit(1);
    }
    if (opts.json) console.log(JSON.stringify(result));
    else console.log(result.tool);
  } catch (e) {
    console.error(e.message);
    process.exit(1);
  }
}