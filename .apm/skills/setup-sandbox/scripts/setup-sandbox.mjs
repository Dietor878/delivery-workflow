#!/usr/bin/env node
// Deja en el proyecto el sandbox preestablecido de Claude Code, Cursor, Codex y opencode.
// Solo escribe dentro del proyecto. No lee configs globales ni cambia origin.
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname, isAbsolute, join, relative, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

export class SetupSandboxError extends Error {
  constructor(message, code = 1) {
    super(message);
    this.code = code;
  }
}

export const GITHUB_DOMAINS = ["api.github.com", "github.com"];

// Registros de paquetes de Node y Python, y la descarga de cabeceras de Node (node-gyp).
// Van en el preset de todas las herramientas: sin ellos, npm install y pip install quedan bloqueados.
export const PACKAGE_DOMAINS = ["registry.npmjs.org", "nodejs.org", "pypi.org", "files.pythonhosted.org"];

export const CODEX_FILE = ".codex/config.toml";
export const CODEX_PROFILE = "github-net";
export const OPENCODE_FILE = "opencode.json";

export const TOOLS = {
  claude: { name: "Claude Code", file: ".claude/settings.local.json", marks: [".claude/agents", ".claude/skills"] },
  cursor: { name: "Cursor", file: ".cursor/sandbox.json", marks: [".cursor/agents"] },
  codex: { name: "Codex", file: CODEX_FILE, marks: [".codex/agents", ".codex"] },
  opencode: { name: "opencode", file: OPENCODE_FILE, marks: [".opencode/agents", OPENCODE_FILE] },
};

// opencode no tiene sandbox de sistema: solo permisos. Formato V2 (`permissions`).
// Gana la última regla que coincide: orden dentro del preset (ask → allow del flujo → allow de comandos que el flujo
// escribe → ask en acciones sensibles → ask de git -C); las reglas de la persona van detrás del bloque del preset y
// pueden contradecirlo.
export const OPENCODE_RULES = [
  { action: "shell", resource: "*", effect: "ask" },
  { action: "shell", resource: "git status *", effect: "allow" },
  { action: "shell", resource: "git diff *", effect: "allow" },
  { action: "shell", resource: "node *", effect: "allow" },
  { action: "shell", resource: "bash *", effect: "allow" },
  { action: "shell", resource: "git add *", effect: "allow" },
  { action: "shell", resource: "git commit *", effect: "allow" },
  { action: "shell", resource: "git fetch *", effect: "allow" },
  { action: "shell", resource: "git pull *", effect: "allow" },
  { action: "shell", resource: "git checkout *", effect: "allow" },
  { action: "shell", resource: "git branch *", effect: "allow" },
  { action: "shell", resource: "git merge *", effect: "allow" },
  { action: "shell", resource: "git rev-parse *", effect: "allow" },
  { action: "shell", resource: "git log *", effect: "allow" },
  { action: "shell", resource: "git show *", effect: "allow" },
  { action: "shell", resource: "gh *", effect: "allow" },
  { action: "shell", resource: "npm *", effect: "allow" },
  { action: "shell", resource: "git show-ref *", effect: "allow" },
  { action: "shell", resource: "git symbolic-ref *", effect: "allow" },
  { action: "shell", resource: "git cat-file *", effect: "allow" },
  { action: "shell", resource: "git remote", effect: "allow" },
  { action: "shell", resource: "git remote *", effect: "allow" },
  { action: "shell", resource: "git read-tree *", effect: "allow" },
  { action: "shell", resource: "git switch *", effect: "allow" },
  { action: "shell", resource: "git worktree *", effect: "allow" },
  { action: "shell", resource: "git -C *", effect: "allow" },
  { action: "shell", resource: "mktemp *", effect: "allow" },
  { action: "shell", resource: "apm install", effect: "allow" },
  { action: "shell", resource: "apm install *", effect: "allow" },
  { action: "shell", resource: "apm approve", effect: "allow" },
  { action: "shell", resource: "apm approve *", effect: "allow" },
  { action: "shell", resource: "opencode models", effect: "allow" },
  { action: "shell", resource: "opencode models *", effect: "allow" },
  { action: "shell", resource: "rm *", effect: "ask" },
  { action: "shell", resource: "git push *", effect: "ask" },
  { action: "shell", resource: "git push", effect: "ask" },
  { action: "shell", resource: "git reset --hard *", effect: "ask" },
  { action: "shell", resource: "git clean *", effect: "ask" },
  { action: "shell", resource: "git -C * push", effect: "ask" },
  { action: "shell", resource: "git -C * push *", effect: "ask" },
  { action: "shell", resource: "git -C * reset --hard", effect: "ask" },
  { action: "shell", resource: "git -C * reset --hard *", effect: "ask" },
  { action: "shell", resource: "git -C * clean", effect: "ask" },
  { action: "shell", resource: "git -C * clean *", effect: "ask" },
];

const isObject = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const sameJson = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const toText = (data) => `${JSON.stringify(data, null, 2)}\n`;

// Preset de cada herramienta: activa su sandbox en el fichero local y fija la allowlist de red.
export function presetFor(tool, domains) {
  if (tool === "claude") return { sandbox: { enabled: true, network: { allowedDomains: [...domains] } } };
  if (tool === "cursor") return { type: "workspace_readwrite", networkPolicy: { default: "deny", allow: [...domains] } };
  throw new SetupSandboxError(`Sin preset JSON para «${tool}».`, 2);
}

// Listas: unión sin duplicar. Objetos: recursivo. Escalares: se fijan solo si la clave no existe;
// si ya tiene otro valor es una elección de la persona: no se toca y queda en notes.
export function mergeInto(existing, wanted, path = "", notes = []) {
  const out = { ...existing };
  for (const [key, value] of Object.entries(wanted)) {
    const here = path ? `${path}.${key}` : key;
    const current = out[key];
    if (Array.isArray(value)) {
      if (current !== undefined && !Array.isArray(current)) throw new SetupSandboxError(`«${here}» no es una lista: no se toca.`, 3);
      const list = [...(current ?? [])];
      for (const item of value) if (!list.some((x) => sameJson(x, item))) list.push(item);
      out[key] = list;
    } else if (isObject(value)) {
      if (current !== undefined && !isObject(current)) throw new SetupSandboxError(`«${here}» no es un objeto: no se toca.`, 3);
      out[key] = mergeInto(current ?? {}, value, here, notes);
    } else if (current === undefined) {
      out[key] = value;
    } else if (!sameJson(current, value)) {
      notes.push(`«${here}» ya tiene ${JSON.stringify(current)}: no se toca (el preset quería ${JSON.stringify(value)}).`);
    }
  }
  return out;
}

export function mergeCursor(existing, wanted) {
  const notes = [];
  const data = mergeInto(existing, wanted ?? { networkPolicy: { allow: [] } }, "", notes);
  return { data, notes };
}

export function mergeClaude(existing, wanted) {
  const notes = [];
  const data = mergeInto(existing, wanted, "", notes);
  return { data, notes };
}

// opencode: el bloque del preset va delante, en el orden de OPENCODE_RULES; las reglas de la persona siguen detrás.
// Una regla de la persona igual a una del preset se quita de su sitio y queda una sola copia, en la posición del preset.
export function mergeOpencode(existing) {
  const current = existing.permissions;
  if (current !== undefined && !Array.isArray(current)) throw new SetupSandboxError("«permissions» de opencode.json no es una lista: no se toca.", 3);
  const list = current ?? [];
  const rest = list.filter((x) => !OPENCODE_RULES.some((rule) => sameJson(x, rule)));
  return { data: { ...existing, permissions: [...OPENCODE_RULES, ...rest] }, notes: [] };
}

export function lineDiff(before, after, label) {
  const a = before === null ? [] : before.replace(/\n$/, "").split("\n");
  const b = after === null ? [] : after.replace(/\n$/, "").split("\n");
  const n = a.length;
  const m = b.length;
  const lcs = Array.from({ length: n + 1 }, () => new Array(m + 1).fill(0));
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) lcs[i][j] = a[i] === b[j] ? lcs[i + 1][j + 1] + 1 : Math.max(lcs[i + 1][j], lcs[i][j + 1]);
  const lines = [`--- ${before === null ? "/dev/null" : `a/${label}`}`, `+++ b/${label}`];
  let i = 0;
  let j = 0;
  while (i < n || j < m) {
    if (i < n && j < m && a[i] === b[j]) lines.push(`  ${a[i++]}`), j++;
    else if (j < m && (i === n || lcs[i][j + 1] > lcs[i + 1][j])) lines.push(`+ ${b[j++]}`);
    else lines.push(`- ${a[i++]}`);
  }
  return `${lines.join("\n")}\n`;
}

export function assertInside(root, path) {
  const rel = relative(root, path);
  if (rel === "" || rel.startsWith("..") || isAbsolute(rel)) throw new SetupSandboxError(`Ruta fuera del proyecto: ${path}. La skill solo escribe dentro del proyecto.`, 1);
}

const REAL_FS = { writeFileSync, renameSync, rmSync, mkdirSync };

export const OUTSIDE_SESSION = "Si tampoco puede fuera del sandbox, ejecuta apply en tu terminal, fuera de la sesión de Claude Code: dentro de su sandbox estos ficheros están protegidos.";

export function writeAll(root, writes, fsOps = REAL_FS) {
  for (const w of writes) assertInside(root, w.path);
  const temps = [];
  const committed = [];
  try {
    for (const w of writes) {
      fsOps.mkdirSync(dirname(w.path), { recursive: true });
      const tmp = `${w.path}.${process.pid}.tmp`;
      temps.push(tmp);
      fsOps.writeFileSync(tmp, w.after);
    }
    for (const [i, w] of writes.entries()) {
      try {
        fsOps.renameSync(temps[i], w.path);
      } catch (e) {
        const restored = [];
        const notRestored = [];
        for (const c of committed.reverse()) {
          try {
            if (c.before === null) fsOps.rmSync(c.path, { force: true });
            else fsOps.writeFileSync(c.path, c.before);
            restored.push(c.file);
          } catch {
            notRestored.push(c.file);
          }
        }
        const written = notRestored;
        const untouched = writes.map((x) => x.file).filter((f) => !written.includes(f));
        const err = new SetupSandboxError(
          [
            `No se pudo escribir ${w.file} (${e.code ?? e.message}).`,
            written.length ? `Quedaron escritos y no se pudieron deshacer: ${written.join(", ")}.` : "No se ha escrito nada.",
            untouched.length ? `Sin cambios: ${untouched.join(", ")}.` : "",
            e.code === "EPERM" || e.code === "EACCES" ? OUTSIDE_SESSION : "",
          ]
            .filter(Boolean)
            .join(" "),
          5,
        );
        Object.assign(err, { failed: w.file, written, untouched, restored });
        throw err;
      }
      committed.push(w);
    }
  } catch (e) {
    if (e instanceof SetupSandboxError) throw e;
    const err = new SetupSandboxError(`No se pudo preparar la escritura (${e.code ?? e.message}). No se ha escrito nada.${e.code === "EPERM" || e.code === "EACCES" ? ` ${OUTSIDE_SESSION}` : ""}`, 5);
    Object.assign(err, { failed: null, written: [], untouched: writes.map((x) => x.file), restored: [] });
    throw err;
  } finally {
    for (const tmp of temps) {
      try {
        fsOps.rmSync(tmp, { force: true });
      } catch {
        /* el temporal ya no existe o no se puede borrar: no tapa el error original */
      }
    }
  }
  return writes.map((w) => w.file);
}

export function readIfExists(path) {
  try {
    return readFileSync(path, "utf8");
  } catch (e) {
    if (e.code === "ENOENT") return null;
    throw e;
  }
}

export function parseProjectJson(text, file) {
  if (text === null || text.trim() === "") return {};
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    throw new SetupSandboxError(`${file} no es un JSON válido: no se toca. Arréglalo y repite.`, 3);
  }
  if (!isObject(data)) throw new SetupSandboxError(`${file} no es un objeto JSON: no se toca.`, 3);
  return data;
}

// Validación mínima del subconjunto de TOML que el paquete lee y escribe: cabeceras, claves con valor y arrays en varias líneas.
// No es un parser completo. Rechaza lo que se ve roto (cabecera sin cerrar, valor vacío, línea suelta, array sin cerrar)
// antes de tocar el fichero; lo demás se deja como está.
export function assertToml(text, file) {
  if (text === null || text.trim() === "") return;
  const trimmed = text.trim();
  const bad = () => {
    throw new SetupSandboxError(`${file} no es un TOML válido: no se toca. Arréglalo y repite.`, 3);
  };
  if (trimmed.startsWith("{") || (trimmed.startsWith("[") && trimmed[1] !== "[" && /"\s*:/.test(trimmed))) bad();
  const count = (s, ch) => s.split(ch).length - 1;
  let depth = 0; // arrays abiertos en varias líneas
  for (const raw of trimmed.split("\n")) {
    const line = raw.replace(/\s+#.*$/, "").trim();
    if (!line || line.startsWith("#")) continue;
    if (depth > 0) {
      depth = Math.max(0, depth + count(line, "[") - count(line, "]"));
      continue;
    }
    if (line.startsWith("[")) {
      if (!/^\[\[?[^[\]]+\]\]?$/.test(line)) bad();
      continue;
    }
    const eq = line.indexOf("=");
    if (eq <= 0) bad();
    if (!/^[A-Za-z0-9_\-."]+$/.test(line.slice(0, eq).trim())) bad();
    const value = line.slice(eq + 1).trim();
    if (!value) bad();
    depth = Math.max(0, count(value, "[") - count(value, "]"));
  }
  if (depth > 0) bad();
}

// TOML: solo se tocan las piezas del perfil que faltan. Lo demás del fichero queda igual.
const isTableHeader = (line) => /^\s*\[/.test(line);

function sectionRange(lines, header) {
  const start = lines.findIndex((l) => l.trim() === header);
  if (start === -1) return null;
  let end = start + 1;
  while (end < lines.length && !isTableHeader(lines[end])) end++;
  return { start, end };
}

// Claves de nivel superior: antes de la primera tabla. Si no están, van al principio del fichero.
function topRange(lines) {
  const firstTable = lines.findIndex(isTableHeader);
  return { start: 0, end: firstTable === -1 ? lines.length : firstTable };
}

function appendBlock(lines, block) {
  if (lines.length && lines[lines.length - 1].trim() !== "") lines.push("");
  lines.push(...block);
}

function findKey(lines, range, key) {
  for (let i = range.start; i < range.end; i++) {
    const m = new RegExp(`^\\s*${key}\\s*=\\s*(.*?)\\s*(#.*)?$`).exec(lines[i]);
    if (m) return { index: i, raw: m[1] };
  }
  return null;
}

function ensureKey(lines, notes, { table, key, value, label }) {
  const range = table === null ? topRange(lines) : sectionRange(lines, table);
  if (!range) {
    appendBlock(lines, [table, `${key} = ${value}`]);
    return;
  }
  const found = findKey(lines, range, key);
  if (!found) {
    lines.splice(table === null ? 0 : range.start + 1, 0, `${key} = ${value}`);
    return;
  }
  if (found.raw !== value) notes.push(`${label} ya tiene ${found.raw}: no se toca (el preset quería ${value}).`);
}

function ensureDomains(lines, notes, domains) {
  const header = `[permissions.${CODEX_PROFILE}.network.domains]`;
  if (!sectionRange(lines, header)) appendBlock(lines, [header]);
  for (const domain of domains) {
    const range = sectionRange(lines, header);
    let current = null;
    for (let i = range.start + 1; i < range.end; i++) {
      const m = /^\s*"([^"]+)"\s*=\s*"(\w+)"\s*$/.exec(lines[i]);
      if (m && m[1] === domain) current = m[2];
    }
    if (current === "allow") continue;
    if (current) {
      notes.push(`«${domain}» ya está en ${header} como «${current}»: no se toca.`);
      continue;
    }
    let at = range.end;
    while (at > range.start + 1 && lines[at - 1].trim() === "") at--;
    lines.splice(at, 0, `"${domain}" = "allow"`);
  }
}

export function mergeCodexPreset(text, domains) {
  assertToml(text, CODEX_FILE);
  const notes = [];
  const lines = text === null ? [] : String(text).replace(/\r/g, "").split("\n");
  if (lines.length && lines[lines.length - 1] === "") lines.pop();
  const profile = `[permissions.${CODEX_PROFILE}]`;
  ensureKey(lines, notes, { table: null, key: "default_permissions", value: `"${CODEX_PROFILE}"`, label: "default_permissions" });
  ensureKey(lines, notes, { table: "[features]", key: "network_proxy", value: "true", label: "features.network_proxy" });
  ensureKey(lines, notes, { table: profile, key: "extends", value: '":workspace"', label: `${profile}.extends` });
  ensureKey(lines, notes, { table: `${profile.slice(0, -1)}.network]`, key: "enabled", value: "true", label: `${profile}.network.enabled` });
  ensureDomains(lines, notes, domains);
  return { text: `${lines.join("\n").replace(/\n*$/, "")}\n`, notes };
}

export function ignoreState(root, file) {
  const tracked = git(root, ["ls-files", "--error-unmatch", "--", file]).status === 0;
  const r = git(root, ["check-ignore", "-v", "--no-index", "--", file]);
  if (r.status !== 0) return { file, ignored: false, byProject: false, tracked };
  const source = r.stdout.split(":")[0];
  const byProject = !isAbsolute(source) && !source.startsWith(".git/") && source.split("/").pop() === ".gitignore";
  return { file, ignored: true, byProject, source, tracked };
}

function planOf(tool, file, path, before, after, notes, forced) {
  const exists = before !== null;
  const unchanged = exists && before === after;
  return {
    tool,
    name: TOOLS[tool].name,
    file,
    path,
    before,
    exists,
    result: forced ?? (unchanged ? "igual" : exists ? "cambiado" : "nuevo"),
    diff: unchanged || forced ? "" : lineDiff(before, after, file),
    after: after ?? before,
    notes,
  };
}

function jsonPlan(tool, file, path, before, existing, merged) {
  const exists = before !== null;
  const unchanged = exists && sameJson(existing, merged.data);
  const after = unchanged ? before : toText(merged.data);
  return planOf(tool, file, path, before, after, [...(merged.notes ?? [])]);
}

export function planFile(root, tool, opts) {
  const t = TOOLS[tool];
  const path = join(root, t.file);
  const before = readIfExists(path);
  if (ignoreState(root, t.file).tracked) {
    return planOf(
      tool,
      t.file,
      path,
      before,
      before,
      [`${t.file} ya está versionado en git: no se escribe. Si quieres que sea tuyo, «git rm --cached ${t.file}» y vuelve a lanzar detect.`],
      "versionado",
    );
  }
  if (tool === "codex") {
    const merged = mergeCodexPreset(before, opts.domains);
    return planOf(tool, t.file, path, before, merged.text, merged.notes);
  }
  if (tool === "opencode") {
    const existing = parseProjectJson(before, t.file);
    if ("permission" in existing) {
      return planOf(tool, t.file, path, before, before, ["opencode.json usa el formato V1 (permission): no se escribe. Pásalo a permissions (V2) y vuelve a lanzar detect."], "omitido");
    }
    const merged = mergeOpencode(existing);
    return jsonPlan(tool, t.file, path, before, existing, merged);
  }
  const existing = parseProjectJson(before, t.file);
  const merged = tool === "claude" ? mergeClaude(existing, presetFor("claude", opts.domains)) : mergeCursor(existing, presetFor("cursor", opts.domains));
  return jsonPlan(tool, t.file, path, before, existing, merged);
}

function git(root, args) {
  const r = spawnSync("git", args, { cwd: root, encoding: "utf8", timeout: 20000 });
  return { status: r.status, stdout: (r.stdout ?? "").trim(), stderr: (r.stderr ?? "").trim(), error: r.error };
}

export const isGitRepo = (root) => git(root, ["rev-parse", "--is-inside-work-tree"]).stdout === "true";

export const GITIGNORE_HEADER = "# setup-sandbox: configuración personal del sandbox, no se versiona";

export function gitignorePlan(root, files) {
  if (!isGitRepo(root)) return { git: false, files: [], missing: [], diff: "", notes: ["No es un repositorio git: no hay nada que ignorar."] };
  const states = files.map((f) => ignoreState(root, f));
  const missing = states.filter((s) => !s.byProject && !s.tracked).map((s) => s.file);
  const notes = [];
  for (const s of states) {
    if (s.tracked) notes.push(`${s.file} ya está versionado: .gitignore no lo saca de git. Si no quieres compartirlo, «git rm --cached ${s.file}».`);
    if (s.ignored && !s.byProject) notes.push(`${s.file} lo ignora otra regla (${s.source}), no el .gitignore del proyecto.`);
  }
  const before = readIfExists(join(root, ".gitignore"));
  const after = missing.length ? appendGitignore(before, missing) : before;
  return { git: true, files: states, missing, diff: missing.length ? lineDiff(before, after, ".gitignore") : "", after, notes };
}

export function appendGitignore(text, files) {
  const base = text ?? "";
  const lines = base.split(/\r?\n/);
  const add = files.filter((f) => !lines.includes(f));
  if (!add.length) return base;
  const block = [...(lines.includes(GITIGNORE_HEADER) ? [] : [GITIGNORE_HEADER]), ...add].join("\n");
  if (base === "") return `${block}\n`;
  return `${base}${base.endsWith("\n") ? "" : "\n"}\n${block}\n`;
}

export function redactUrl(url) {
  if (!url) return url;
  return url.replace(/^([a-z][a-z0-9+.-]*:\/\/)([^@/]*)@/i, (_, scheme, userinfo) => {
    if (!/^ssh/i.test(scheme)) return scheme;
    const user = userinfo.split(":")[0];
    return user ? `${scheme}${user}@` : scheme;
  });
}

export const redactText = (text) => String(text ?? "").replace(/([a-z][a-z0-9+.-]*:\/\/)[^@\s/]*@/gi, "$1");

export function parseOrigin(raw) {
  if (!raw) return { url: null, ssh: false, https: null };
  const url = redactUrl(raw);
  const scp = raw.match(/^(?:[^@/]+@)([^:/]+):(?!\/)(.+?)(?:\.git)?\/?$/);
  const ssh = raw.match(/^ssh:\/\/(?:[^@/]+@)?([^/:]+)(?::\d+)?\/(.+?)(?:\.git)?\/?$/);
  const m = scp ?? ssh;
  if (!m) return { url, ssh: false, https: null };
  const host = m[1] === "ssh.github.com" || m[1] === "altssh.gitlab.com" ? m[1].replace(/^(ssh|altssh)\./, "") : m[1];
  return { url, ssh: true, https: `https://${host}/${m[2]}.git` };
}

export function originState(root) {
  const r = git(root, ["remote", "get-url", "origin"]);
  const o = parseOrigin(r.status === 0 ? r.stdout : null);
  const notes = [];
  if (o.ssh) notes.push(`origin es SSH (${o.url}): dentro del sandbox no resuelve. Propuesta: ${o.https}.`);
  return { ...o, raw: r.status === 0 ? r.stdout : null, notes };
}

function envValue(text, name) {
  const pattern = new RegExp(`^[ \\t]*(?:export[ \\t]+)?${name}[ \\t]*=(.*)$`);
  let raw = null;
  for (const line of text.split("\n")) {
    const match = line.replace(/\r$/, "").match(pattern);
    if (match) raw = match[1];
  }
  if (raw === null) return null;
  const value = raw.trim();
  const quoted = value.match(/^(?:"([^"]*)"|'([^']*)')(?:\s+#.*)?$/);
  if (quoted) return quoted[1] ?? quoted[2];
  return value.replace(/\s+#.*$/, "");
}

function setting(name, { root, env }) {
  if (env[name]?.trim()) return env[name].trim();
  const file = readIfExists(join(root, ".env"));
  return (file && envValue(file, name)) || null;
}

function originHost(raw) {
  if (!raw) return null;
  const text = String(raw).trim();
  const scp = text.match(/^(?:[^@/\\]+@)?([^/\\:]{2,}):(?!\/\/)(.+)$/);
  if (scp) {
    const host = scp[1].toLowerCase();
    return host === "altssh.gitlab.com" ? "gitlab.com" : host;
  }
  try {
    const withScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(text) ? text : `https://${text}`;
    const host = new URL(withScheme).hostname.toLowerCase();
    return host === "altssh.gitlab.com" ? "gitlab.com" : host || null;
  } catch {
    return null;
  }
}

function urlHost(value) {
  if (!value) return null;
  try {
    return new URL(value).hostname.toLowerCase() || null;
  } catch {
    return null;
  }
}

// Dominios del preset: el forge (GitHub o GitLab) y los registros de paquetes.
export function presetDomains(root, env = process.env) {
  return [...new Set([...allowlistDomains(root, env), ...PACKAGE_DOMAINS])];
}

export function allowlistDomains(root, env = process.env) {
  const declared = setting("GIT_WORKFLOW_FORGE", { root, env })?.toLowerCase() ?? null;
  const origin = originState(root);
  const host = originHost(origin.raw);
  const forge = declared === "gitlab" || declared === "github" ? declared : host === "gitlab.com" ? "gitlab" : "github";
  if (forge !== "gitlab") return [...GITHUB_DOMAINS];
  const hosts = [];
  if (host) hosts.push(host);
  const extra = urlHost(setting("GIT_WORKFLOW_FORGE_URL", { root, env }));
  if (extra && !hosts.includes(extra)) hosts.push(extra);
  return hosts.length ? hosts : ["gitlab.com"];
}

export function toolsPresent(root) {
  return Object.entries(TOOLS)
    .filter(([, t]) => t.marks.some((m) => existsSync(join(root, m))))
    .map(([tool]) => tool);
}

const SCRIPT = fileURLToPath(import.meta.url);

export function applyCommand(root, opts) {
  const rel = relative(root, SCRIPT);
  const script = rel.startsWith("..") || isAbsolute(rel) ? SCRIPT : rel;
  const args = ["node", JSON.stringify(script), "apply"];
  if (opts.gitignore) args.push("--gitignore");
  if (opts.target) args.push("--target", opts.target);
  return args.join(" ");
}

function publicFiles(plans) {
  return plans.map(({ after, before, path, ...rest }) => rest);
}

// Qué herramientas cubre esta orden y cuáles se omiten, para decirlo a la persona sin adivinar.
// Sin --target: solo las que tienen local. Con --target: solo esa.
export function scopeOf(tools, opts) {
  const skipped = Object.keys(TOOLS)
    .filter((t) => !tools.includes(t))
    .map((t) => ({ tool: t, name: TOOLS[t].name, reason: opts.target ? "fuera de --target" : "sin local en el proyecto" }));
  return { tools: tools.map((t) => ({ tool: t, name: TOOLS[t].name })), skipped };
}

export function detectReport({ root, tools, opts, env = process.env }) {
  const domains = presetDomains(root, env);
  const plans = tools.map((tool) => planFile(root, tool, { domains }));
  const gi = gitignorePlan(
    root,
    tools.map((t) => TOOLS[t].file),
  );
  const { after: _after, ...gitignore } = gi;
  // raw es la URL sin redactar, con credenciales si las tiene: no sale en el JSON.
  const { raw: _raw, ...origin } = originState(root);
  return {
    root,
    scope: scopeOf(tools, opts),
    files: publicFiles(plans),
    applyCommand: applyCommand(root, opts),
    gitignore,
    origin,
  };
}

export function applyAll({ root, tools, opts, env = process.env, fsOps = REAL_FS }) {
  const domains = presetDomains(root, env);
  const plans = tools.map((tool) => planFile(root, tool, { domains }));
  const gi = gitignorePlan(
    root,
    tools.map((t) => TOOLS[t].file),
  );
  const writes = plans.filter((p) => p.result === "nuevo" || p.result === "cambiado").map((p) => ({ file: p.file, path: p.path, before: p.before, after: p.after }));
  if (opts.gitignore && gi.missing.length) writes.push({ file: ".gitignore", path: join(root, ".gitignore"), before: readIfExists(join(root, ".gitignore")), after: gi.after });
  writeAll(root, writes, fsOps);
  const files = plans.map(({ after, diff, before, path, ...rest }) => rest);

  let gitignore = { result: "sin cambios" };
  if (opts.gitignore && gi.missing.length) {
    gitignore = { result: "cambiado", added: gi.missing };
  } else if (gi.missing.length) {
    gitignore = { result: "pendiente", missing: gi.missing };
  }
  gitignore.notes = gi.notes;

  return { scope: scopeOf(tools, opts), files, gitignore, notes: [] };
}

export const USAGE = [
  "Uso: setup-sandbox.mjs <detect|apply> [opciones]",
  "  detect    Qué escribiría apply (diff por fichero) y .gitignore (JSON). No escribe nada.",
  "  apply     Escribe el sandbox preestablecido en las herramientas presentes. Si el sandbox de Claude Code impide escribir .claude/settings.local.json, lánzalo en la terminal, fuera de la sesión.",
  "Opciones: --gitignore  --target claude|cursor|codex|opencode  --root RUTA",
].join("\n");

export function parseArgs(argv) {
  const opts = { command: argv[0], gitignore: false, target: null, root: null };
  const value = (i, flag) => {
    if (i >= argv.length || argv[i].startsWith("--")) throw new SetupSandboxError(`${flag} necesita un valor.\n${USAGE}`, 2);
    return argv[i];
  };
  for (let i = 1; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--gitignore") opts.gitignore = true;
    else if (a === "--target") {
      const v = value(++i, a);
      if (!TOOLS[v]) throw new SetupSandboxError(`Herramienta desconocida: «${v}». Vale claude, cursor, codex u opencode.`, 2);
      opts.target = v;
    } else if (a === "--root") opts.root = value(++i, a);
    else throw new SetupSandboxError(`Argumento desconocido: ${a}\n${USAGE}`, 2);
  }
  return opts;
}

function resolveRoot(opts) {
  if (opts.root) return resolve(opts.root);
  const r = spawnSync("git", ["rev-parse", "--show-toplevel"], { encoding: "utf8" });
  return r.status === 0 && r.stdout.trim() ? r.stdout.trim() : process.cwd();
}

export function run(argv, env = process.env) {
  const opts = parseArgs(argv);
  if (!["detect", "apply"].includes(opts.command)) throw new SetupSandboxError(USAGE, 2);
  const root = resolveRoot(opts);
  const present = toolsPresent(root);
  const tools = opts.target ? [opts.target] : present;
  if (!tools.length) {
    throw new SetupSandboxError(
      "No hay local de Claude Code (.claude/agents o .claude/skills), Cursor (.cursor/agents), Codex (.codex/agents o .codex) ni opencode (.opencode/agents u opencode.json). Ejecuta apm install antes.",
      3,
    );
  }
  if (opts.target && !present.includes(opts.target)) throw new SetupSandboxError(`No hay local de ${TOOLS[opts.target].name} en este proyecto. ¿Has ejecutado apm install?`, 3);
  const args = { root, tools, opts, env };
  return JSON.stringify(opts.command === "detect" ? detectReport(args) : applyAll(args), null, 2);
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  try {
    console.log(run(process.argv.slice(2)));
  } catch (e) {
    console.error(e.message);
    process.exit(e instanceof SetupSandboxError ? e.code : 1);
  }
}
