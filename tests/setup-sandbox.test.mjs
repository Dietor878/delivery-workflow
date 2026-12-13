import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync as renameSyncReal, rmSync as rmSyncReal, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as setupSandbox from "../.apm/skills/setup-sandbox/scripts/setup-sandbox.mjs";
import { run as expandRun, KEYS } from "../.apm/skills/expand-sandbox/scripts/expand-sandbox.mjs";

const { OPENCODE_RULES, SetupSandboxError, assertInside, OUTSIDE_SESSION, writeAll, run } = setupSandbox;

// git no lee la config global de quien ejecuta los tests: sus reglas de ignore cambiarían los resultados.
const isolation = mkdtempSync(join(tmpdir(), "ss-git-"));
writeFileSync(join(isolation, "gitconfig"), "");
process.env.GIT_CONFIG_GLOBAL = join(isolation, "gitconfig");
process.env.GIT_CONFIG_NOSYSTEM = "1";
process.env.XDG_CONFIG_HOME = isolation;

const GITHUB_HOSTS = ["api.github.com", "github.com"];
const PACKAGE_HOSTS = ["registry.npmjs.org", "nodejs.org", "pypi.org", "files.pythonhosted.org"];
// Lo que escribe el preset con forge GitHub: el forge y los registros de paquetes.
const PRESET_HOSTS = [...GITHUB_HOSTS, ...PACKAGE_HOSTS];
const CUT_EXPORTS = ["ALLOW_RULES", "ASK_RULES", "claudeLevel", "verifyChecks", "watchmanState"];

function project({ tools = ["claude", "cursor"], origin = "https://github.com/acme/app.git", gitignore = "node_modules\n" } = {}) {
  const root = mkdtempSync(join(tmpdir(), "ss-"));
  execFileSync("git", ["init", "-q"], { cwd: root });
  if (origin) execFileSync("git", ["remote", "add", "origin", origin], { cwd: root });
  for (const t of tools) mkdirSync(join(root, `.${t}`, "agents"), { recursive: true });
  if (gitignore !== null) writeFileSync(join(root, ".gitignore"), gitignore);
  mkdirSync(join(root, "_home"));
  return root;
}
const homeOf = (root) => join(root, "_home");
const read = (root, file) => readFileSync(join(root, file), "utf8");
const json = (root, file) => JSON.parse(read(root, file));
const write = (base, file, text) => {
  mkdirSync(join(base, file, ".."), { recursive: true });
  writeFileSync(join(base, file), text);
};
const envOf = (root, extra = {}) => ({ PATH: "", HOME: homeOf(root), ...extra });
const exec = (root, args, extra = {}) => JSON.parse(run([...args, "--root", root], envOf(root, extra)));
const expand = (root, args) => JSON.parse(expandRun([...args, "--root", root]));
const fails = (root, args, code) => {
  assert.throws(() => run([...args, "--root", root], envOf(root)), (e) => e instanceof SetupSandboxError && e.code === code);
};
const expandFails = (root, args, code) => {
  assert.throws(() => expandRun([...args, "--root", root]), (e) => e instanceof SetupSandboxError && e.code === code);
};
const sameHosts = (actual, expected) => {
  assert.deepEqual([...actual].sort(), [...expected].sort());
  for (const d of actual) assert.ok(!String(d).includes("*"), d);
};
const tomlHosts = (text) => [...String(text).matchAll(/^\s*"([^"]+)"\s*=\s*"allow"\s*$/gm)].map((m) => m[1]);
const originUrl = (root) => execFileSync("git", ["remote", "get-url", "origin"], { cwd: root, encoding: "utf8" }).trim();

test("detect y apply escriben solo la allowlist de las herramientas presentes", () => {
  const both = project({ tools: ["claude", "cursor"] });
  const d = exec(both, ["detect"]);
  assert.deepEqual(d.files.map((f) => f.tool).sort(), ["claude", "cursor"]);
  assert.deepEqual(d.files.map((f) => f.result), ["nuevo", "nuevo"]);
  assert.ok(d.files.every((f) => f.diff.includes("+++ b/")));
  assert.ok(!existsSync(join(both, ".claude/settings.local.json")), "detect no escribe");
  assert.ok(!existsSync(join(both, ".cursor/sandbox.json")));
  assert.ok(!existsSync(join(both, ".codex/config.toml")));
  assert.match(d.applyCommand, /^node ".*setup-sandbox\.mjs" apply$/);
  exec(both, ["apply"]);
  sameHosts(json(both, ".claude/settings.local.json").sandbox.network.allowedDomains, PRESET_HOSTS);
  sameHosts(json(both, ".cursor/sandbox.json").networkPolicy.allow, PRESET_HOSTS);
  assert.ok(!existsSync(join(both, ".codex/config.toml")));
  assert.ok(!existsSync(join(both, ".claude/settings.json")), "no escribe el fichero compartido");

  const onlyCursor = project({ tools: ["cursor"] });
  assert.deepEqual(exec(onlyCursor, ["detect"]).files.map((f) => f.tool), ["cursor"]);
  exec(onlyCursor, ["apply"]);
  assert.ok(!existsSync(join(onlyCursor, ".claude/settings.local.json")));
  sameHosts(json(onlyCursor, ".cursor/sandbox.json").networkPolicy.allow, PRESET_HOSTS);

  const withCodex = project({ tools: ["claude", "cursor", "codex"] });
  exec(withCodex, ["apply"]);
  const toml = read(withCodex, ".codex/config.toml");
  sameHosts(tomlHosts(toml), PRESET_HOSTS);
  assert.match(toml, /default_permissions = "github-net"/);
  assert.match(toml, /network_proxy = true/);
  assert.match(toml, /extends = ":workspace"/);
  assert.ok(!toml.includes("sandbox_mode"));

  write(both, ".claude/settings.local.json", JSON.stringify({ model: "x", sandbox: { network: { allowedDomains: ["x.com"] } } }));
  exec(both, ["apply"]);
  const merged = json(both, ".claude/settings.local.json");
  assert.equal(merged.model, "x");
  sameHosts(merged.sandbox.network.allowedDomains, ["x.com", ...PRESET_HOSTS]);
});

test("solo toca las herramientas con local y dice cuáles omite", () => {
  const onlyClaude = project({ tools: ["claude"] });
  const d = exec(onlyClaude, ["detect"]);
  assert.deepEqual(d.scope.tools.map((t) => t.tool), ["claude"]);
  assert.deepEqual(d.scope.skipped.map((s) => s.tool).sort(), ["codex", "cursor", "opencode"]);
  assert.ok(d.scope.skipped.every((s) => s.reason === "sin local en el proyecto"));
  const a = exec(onlyClaude, ["apply"]);
  assert.deepEqual(a.scope.tools.map((t) => t.tool), ["claude"]);
  assert.ok(existsSync(join(onlyClaude, ".claude/settings.local.json")));
  assert.ok(!existsSync(join(onlyClaude, ".cursor/sandbox.json")));
  assert.ok(!existsSync(join(onlyClaude, ".codex/config.toml")));
  assert.ok(!existsSync(join(onlyClaude, "opencode.json")));

  const claudeAndCursor = project({ tools: ["claude", "cursor"] });
  const t = exec(claudeAndCursor, ["detect", "--target", "cursor"]);
  assert.deepEqual(t.scope.tools.map((x) => x.tool), ["cursor"]);
  assert.ok(t.scope.skipped.some((s) => s.tool === "claude" && s.reason === "fuera de --target"));
});

test("apply dos veces da igual", () => {
  const root = project({ tools: ["claude", "cursor", "codex"] });
  exec(root, ["apply", "--gitignore"]);
  const before = [read(root, ".claude/settings.local.json"), read(root, ".cursor/sandbox.json"), read(root, ".codex/config.toml"), read(root, ".gitignore")];
  const again = exec(root, ["apply", "--gitignore"]);
  assert.deepEqual(again.files.map((f) => f.result), ["igual", "igual", "igual"]);
  assert.equal(again.gitignore.result, "sin cambios");
  assert.deepEqual([read(root, ".claude/settings.local.json"), read(root, ".cursor/sandbox.json"), read(root, ".codex/config.toml"), read(root, ".gitignore")], before);
  assert.deepEqual(exec(root, ["detect"]).files.map((f) => f.result), ["igual", "igual", "igual"]);
});

test("gitignore añade rutas y no saca un fichero versionado", () => {
  const root = project();
  const d = exec(root, ["detect"]);
  assert.ok(d.gitignore.missing.includes(".claude/settings.local.json"));
  assert.ok(d.gitignore.missing.includes(".cursor/sandbox.json"));
  assert.ok(d.gitignore.diff.includes("+ .cursor/sandbox.json"));
  exec(root, ["apply"]);
  assert.equal(read(root, ".gitignore"), "node_modules\n", "sin --gitignore no cambia");
  const withGi = exec(root, ["detect", "--gitignore"]);
  assert.match(withGi.applyCommand, / --gitignore/);
  exec(root, ["apply", "--gitignore"]);
  const text = read(root, ".gitignore");
  assert.equal(text.split("\n").filter((l) => l === ".cursor/sandbox.json").length, 1);
  assert.equal(exec(root, ["detect"]).gitignore.missing.length, 0);
  assert.equal(execFileSync("git", ["status", "--porcelain", "--", ".claude", ".cursor"], { cwd: root, encoding: "utf8" }), "");

  const tracked = project({ gitignore: ".claude/settings.local.json\n.cursor/sandbox.json\n" });
  write(tracked, ".cursor/sandbox.json", "{}\n");
  execFileSync("git", ["add", "-f", ".cursor/sandbox.json"], { cwd: tracked });
  const t = exec(tracked, ["detect"]);
  assert.deepEqual(t.gitignore.missing, []);
  assert.ok(t.gitignore.notes.some((n) => n.includes("ya está versionado")));
});

test("con origin GitLab los dominios son el host GitLab", () => {
  const root = project({ origin: "https://gitlab.com/acme/app.git", tools: ["claude", "cursor", "codex"] });
  exec(root, ["apply"]);
  sameHosts(json(root, ".claude/settings.local.json").sandbox.network.allowedDomains, ["gitlab.com", ...PACKAGE_HOSTS]);
  sameHosts(json(root, ".cursor/sandbox.json").networkPolicy.allow, ["gitlab.com", ...PACKAGE_HOSTS]);
  sameHosts(tomlHosts(read(root, ".codex/config.toml")), ["gitlab.com", ...PACKAGE_HOSTS]);
  for (const text of [read(root, ".claude/settings.local.json"), read(root, ".cursor/sandbox.json"), read(root, ".codex/config.toml")]) {
    assert.ok(!text.includes("github.com"));
    assert.ok(!text.includes("api.github.com"));
  }

  const custom = project({ origin: "https://git.acme.test/g/app.git", tools: ["cursor"] });
  exec(custom, ["apply"], { GIT_WORKFLOW_FORGE: "gitlab", GIT_WORKFLOW_FORGE_URL: "https://gitlab.acme.test" });
  sameHosts(json(custom, ".cursor/sandbox.json").networkPolicy.allow, ["git.acme.test", "gitlab.acme.test", ...PACKAGE_HOSTS]);
});

test("expand fusiona un dominio en las herramientas presentes", () => {
  const root = project({ tools: ["claude", "cursor", "codex"] });
  exec(root, ["apply"]);
  write(root, ".claude/settings.local.json", JSON.stringify({ model: "x", sandbox: { network: { allowedDomains: GITHUB_HOSTS } } }));
  const d = expand(root, ["detect", "--domain", "registry.npmjs.org"]);
  assert.equal(d.keys.claude, KEYS.domain.claude);
  assert.equal(d.keys.cursor, KEYS.domain.cursor);
  assert.equal(d.keys.codex, KEYS.domain.codex);
  assert.equal(json(root, ".claude/settings.local.json").model, "x");
  assert.match(d.applyCommand, /expand-sandbox\.mjs" apply --domain registry\.npmjs\.org\b/);
  expand(root, ["apply", "--domain", "registry.npmjs.org"]);
  const claude = json(root, ".claude/settings.local.json");
  assert.equal(claude.model, "x");
  sameHosts(claude.sandbox.network.allowedDomains, [...GITHUB_HOSTS, "registry.npmjs.org"]);
  sameHosts(json(root, ".cursor/sandbox.json").networkPolicy.allow, PRESET_HOSTS);
  sameHosts(tomlHosts(read(root, ".codex/config.toml")), PRESET_HOSTS);
});

test("expand añade el socket en Claude y pasa origin SSH a HTTPS", () => {
  const root = project({ origin: "git@github.com:acme/app.git", tools: ["claude", "cursor"] });
  exec(root, ["apply"]);
  const cursorBefore = read(root, ".cursor/sandbox.json");
  const sock = join(root, ".claude", "agent.sock");
  const d = expand(root, ["detect", "--unix-socket", sock]);
  assert.equal(d.keys.claude, KEYS.socket.claude);
  assert.ok(!("cursor" in d.keys));
  expand(root, ["apply", "--unix-socket", sock]);
  assert.deepEqual(json(root, ".claude/settings.local.json").sandbox.network.allowUnixSockets, [sock]);
  assert.equal(read(root, ".cursor/sandbox.json"), cursorBefore, "Cursor no cambia con el socket");

  const sshSecret = project({ origin: "ssh://git:SECRETO@github.com/acme/app.git", tools: ["cursor"] });
  const shown = expandRun(["detect", "--origin-https", "--root", sshSecret]);
  assert.ok(!shown.includes("SECRETO"));
  const https = expand(sshSecret, ["apply", "--origin-https"]);
  assert.equal(https.origin.result, "cambiado");
  assert.equal(originUrl(sshSecret), "https://github.com/acme/app.git");
  assert.ok(!JSON.stringify(https).includes("SECRETO"));

  const secret = "https://x-access-token:SECRETO@github.com/acme/app.git";
  const already = project({ origin: secret, tools: ["cursor"] });
  const again = expand(already, ["apply", "--origin-https"]);
  assert.ok(again.notes?.some((n) => n.includes("ya es HTTPS")) || again.origin.result === "sin cambios");
  assert.equal(originUrl(already), secret);
});

test("sin agentes sale con error y no escribe", () => {
  const root = project({ tools: [] });
  fails(root, ["detect"], 3);
  fails(root, ["apply"], 3);
  expandFails(root, ["detect", "--domain", "example.com"], 3);
  assert.ok(!existsSync(join(root, ".claude/settings.local.json")));
  assert.ok(!existsSync(join(root, ".cursor/sandbox.json")));
  assert.ok(!existsSync(join(root, ".codex/config.toml")));
});

test("JSON inválido no se toca", () => {
  const root = project();
  write(root, ".cursor/sandbox.json", "{");
  fails(root, ["apply"], 3);
  assert.equal(read(root, ".cursor/sandbox.json"), "{");
  assert.ok(!existsSync(join(root, ".claude/settings.local.json")));

  const toml = project({ tools: ["codex"] });
  write(toml, ".codex/config.toml", '{"no":"toml"}');
  expandFails(toml, ["apply", "--domain", "example.com"], 3);
  assert.equal(read(toml, ".codex/config.toml"), '{"no":"toml"}');
});

test("ruta fuera del proyecto se rechaza", () => {
  const root = project();
  assert.throws(() => assertInside(root, join(root, "..", "x")), (e) => e instanceof SetupSandboxError && e.code === 1);
  assert.throws(() => assertInside(root, join(root, "..", ".claude", "settings.json")), SetupSandboxError);
  assertInside(root, join(root, ".claude", "settings.local.json"));
  expandFails(root, ["apply", "--unix-socket", "/tmp/fuera.sock"], 1);
  assert.ok(!existsSync(join(root, ".claude/settings.local.json")));
});

test("expand sin atribución no escribe", () => {
  const root = project();
  expandFails(root, ["detect", "--error", "falló algo sin host ni socket"], 3);
  expandFails(root, ["apply", "--error", "falló algo sin host ni socket"], 3);
  assert.ok(!existsSync(join(root, ".claude/settings.local.json")));
  assert.ok(!existsSync(join(root, ".cursor/sandbox.json")));
});

test("apply no escribe modos restrictivos ni lee globales", () => {
  for (const name of CUT_EXPORTS) assert.ok(!(name in setupSandbox), name);
  const root = project({ origin: "git@github.com:acme/app.git", tools: ["claude", "cursor"] });
  const home = homeOf(root);
  write(home, ".claude/settings.json", JSON.stringify({ sandbox: { enabled: false } }));
  write(home, ".cursor/sandbox.json", JSON.stringify({ networkPolicy: { default: "allow" } }));
  const beforeHome = [read(home, ".claude/settings.json"), read(home, ".cursor/sandbox.json")];
  const d = exec(root, ["detect"]);
  assert.ok(!("globals" in d) || d.globals == null, "no lee configs globales para conflictos");
  exec(root, ["apply"]);
  assert.deepEqual([read(home, ".claude/settings.json"), read(home, ".cursor/sandbox.json")], beforeHome);
  const claude = json(root, ".claude/settings.local.json");
  const cursor = json(root, ".cursor/sandbox.json");
  assert.equal(claude.sandbox.enabled, true, "el preset activa el sandbox en el local");
  assert.ok(!("failIfUnavailable" in claude.sandbox));
  assert.ok(!("autoAllowBashIfSandboxed" in claude.sandbox));
  assert.ok(!("permissions" in claude));
  assert.equal(cursor.networkPolicy.default, "deny");
  assert.ok(!read(root, ".claude/settings.local.json").includes("failIfUnavailable"));
  assert.equal(originUrl(root), "git@github.com:acme/app.git", "el arranque no cambia origin");
  assert.ok(!d.applyCommand.includes("--origin-https"));
  assert.ok(!d.applyCommand.includes("--watchman"));
  assert.throws(() => run(["verify", "--root", root], envOf(root)), SetupSandboxError);
});

test("preset por herramienta en un proyecto limpio", () => {
  const root = project({ tools: ["claude", "cursor", "codex", "opencode"] });
  const d = exec(root, ["detect"]);
  assert.deepEqual(d.files.map((f) => f.tool).sort(), ["claude", "codex", "cursor", "opencode"]);
  exec(root, ["apply"]);

  const claude = json(root, ".claude/settings.local.json");
  assert.equal(claude.sandbox.enabled, true);
  sameHosts(claude.sandbox.network.allowedDomains, PRESET_HOSTS);

  const cursor = json(root, ".cursor/sandbox.json");
  assert.equal(cursor.type, "workspace_readwrite");
  assert.equal(cursor.networkPolicy.default, "deny");
  sameHosts(cursor.networkPolicy.allow, PRESET_HOSTS);

  const toml = read(root, ".codex/config.toml");
  assert.match(toml, /^default_permissions = "github-net"/m);
  assert.match(toml, /\[features\]\nnetwork_proxy = true/);
  assert.match(toml, /\[permissions\.github-net\]\nextends = ":workspace"/);
  assert.match(toml, /\[permissions\.github-net\.network\]\nenabled = true/);
  assert.ok(!toml.includes("sandbox_mode"));
  sameHosts(tomlHosts(toml), PRESET_HOSTS);

  const oc = json(root, "opencode.json");
  assert.equal(oc.permissions.length, OPENCODE_RULES.length);
  assert.deepEqual(oc.permissions, OPENCODE_RULES);

  assert.deepEqual(exec(root, ["detect"]).files.map((f) => f.result), ["igual", "igual", "igual", "igual"]);
});

test("opencode conserva sus reglas, con --target solo toca opencode y no escribe el formato V1", () => {
  const root = project({ tools: ["opencode"] });
  write(root, "opencode.json", JSON.stringify({ mcp: {}, permissions: [{ action: "shell", resource: "git push *", effect: "allow" }] }));
  const only = exec(root, ["detect", "--target", "opencode"]);
  assert.deepEqual(only.files.map((f) => f.tool), ["opencode"]);
  exec(root, ["apply"]);
  const oc = json(root, "opencode.json");
  assert.deepEqual(oc.mcp, {});
  assert.equal(oc.permissions.length, OPENCODE_RULES.length + 1);
  assert.deepEqual(oc.permissions.at(-1), { action: "shell", resource: "git push *", effect: "allow" }, "la regla de la persona queda después");
  assert.equal(exec(root, ["apply"]).files[0].result, "igual");

  const v1 = project({ tools: ["opencode"] });
  write(v1, "opencode.json", JSON.stringify({ permission: { bash: "ask" } }));
  const before = read(v1, "opencode.json");
  const d = exec(v1, ["apply"]);
  assert.equal(read(v1, "opencode.json"), before);
  assert.equal(d.files[0].result, "omitido");
  assert.ok(d.files[0].notes.some((n) => n.includes("V1")));
});

test("no sobrescribe una elección previa de la persona", () => {
  const root = project({ tools: ["claude", "cursor"] });
  write(root, ".claude/settings.local.json", JSON.stringify({ sandbox: { enabled: false } }));
  write(root, ".cursor/sandbox.json", JSON.stringify({ type: "insecure_none" }));
  exec(root, ["apply"]);
  assert.equal(json(root, ".claude/settings.local.json").sandbox.enabled, false);
  sameHosts(json(root, ".claude/settings.local.json").sandbox.network.allowedDomains, PRESET_HOSTS);
  assert.equal(json(root, ".cursor/sandbox.json").type, "insecure_none");
  sameHosts(json(root, ".cursor/sandbox.json").networkPolicy.allow, PRESET_HOSTS);
  const d = exec(root, ["detect"]);
  assert.ok(d.files.find((f) => f.tool === "claude").notes.some((n) => n.includes("sandbox.enabled")));
  assert.ok(d.files.find((f) => f.tool === "cursor").notes.some((n) => n.includes("type")));
});

test("un fichero versionado no se escribe", () => {
  const root = project({ tools: ["cursor"], gitignore: null });
  write(root, ".cursor/sandbox.json", '{"networkPolicy":{"allow":["x.com"]}}\n');
  execFileSync("git", ["add", "-f", ".cursor/sandbox.json"], { cwd: root });
  const before = read(root, ".cursor/sandbox.json");
  const d = exec(root, ["apply"]);
  assert.equal(read(root, ".cursor/sandbox.json"), before);
  const f = d.files.find((x) => x.tool === "cursor");
  assert.equal(f.result, "versionado");
  assert.ok(f.notes.some((n) => n.includes("ya está versionado")));
});

test("codex con un fichero propio añade solo lo que falta", () => {
  const root = project({ tools: ["codex"] });
  write(
    root,
    ".codex/config.toml",
    'model = "x"\n\n[features]\nother = true\n\n[permissions.github-net]\nextends = ":workspace"\n\n[permissions.github-net.network]\nenabled = true\n\n[permissions.github-net.network.domains]\n"github.com" = "allow"\n',
  );
  const d = exec(root, ["apply"]);
  const toml = read(root, ".codex/config.toml");
  assert.match(toml, /^default_permissions = "github-net"/m);
  assert.match(toml, /model = "x"/);
  assert.match(toml, /\[features\]\nnetwork_proxy = true\nother = true/);
  assert.equal(toml.split("[permissions.github-net]").length, 2, "no duplica el perfil");
  sameHosts(tomlHosts(toml), PRESET_HOSTS);
  assert.equal(d.files[0].result, "cambiado");

  const other = project({ tools: ["codex"] });
  write(other, ".codex/config.toml", 'default_permissions = "otro"\n');
  const o = exec(other, ["apply"]);
  assert.equal(read(other, ".codex/config.toml").match(/default_permissions = "(\w[\w-]*)"/)[1], "otro");
  assert.ok(o.files[0].notes.some((n) => n.includes("default_permissions")));
});

test("expand no atribuye un dominio a «by» en un bloqueo de permisos", () => {
  const root = project({ tools: ["claude"], gitignore: null });
  expandFails(root, ["detect", "--error", "Command blocked by permission rule"], 3);
  assert.equal(existsSync(join(root, ".claude/settings.local.json")), false);
});

test("expand con opencode explica la regla de permiso y no escribe", () => {
  const root = project({ tools: ["opencode"], gitignore: null });
  const d = expand(root, ["detect", "--error", "shell git push denied by permission rule"]);
  assert.deepEqual(d.changes, []);
  assert.match(d.notes[0], /permissions/);
  assert.equal(existsSync(join(root, "opencode.json")), false);
});

test("expand con Claude y opencode no explica un error sin host como si fuera de opencode", () => {
  const root = project({ tools: ["claude", "opencode"], gitignore: null });
  expandFails(root, ["detect", "--error", "Permission denied: open '/etc/hosts'"], 3);
  assert.equal(existsSync(join(root, ".claude/settings.local.json")), false);
});

test("un TOML roto de Codex no se toca", () => {
  const root = project({ tools: ["codex"], gitignore: null });
  for (const broken of ['[features\nnetwork_proxy = true\n', 'default_permissions = \n', 'esto no es toml\n']) {
    write(root, ".codex/config.toml", broken);
    fails(root, ["apply"], 3);
    assert.equal(read(root, ".codex/config.toml"), broken, `no se toca: ${JSON.stringify(broken)}`);
  }
});

test("detect no imprime credenciales de origin", () => {
  const root = project({ origin: "https://x-access-token:SECRETO@github.com/acme/app.git", tools: ["cursor"] });
  const d = exec(root, ["detect"]);
  assert.ok(!JSON.stringify(d).includes("SECRETO"));
  assert.ok(!run(["detect", "--root", root], envOf(root)).includes("SECRETO"));
  assert.equal(d.origin.url, "https://github.com/acme/app.git");
});

test("expand no escribe un fichero versionado", () => {
  const root = project({ tools: ["cursor"], gitignore: null });
  write(root, ".cursor/sandbox.json", '{"networkPolicy":{"allow":["api.github.com"]}}\n');
  execFileSync("git", ["add", "-f", ".cursor/sandbox.json"], { cwd: root });
  const before = read(root, ".cursor/sandbox.json");
  const d = expand(root, ["apply", "--domain", "registry.npmjs.org"]);
  assert.equal(read(root, ".cursor/sandbox.json"), before, "expand no toca un fichero versionado");
  assert.equal(d.files[0].result, "versionado");
});

function failingFs(failOn) {
  return {
    writeFileSync,
    mkdirSync,
    rmSync: rmSyncReal,
    renameSync: (from, to) => {
      if (to.endsWith(failOn)) throw Object.assign(new Error(`EPERM: operation not permitted, rename '${from}' -> '${to}'`), { code: "EPERM" });
      return renameSyncReal(from, to);
    },
  };
}

test("settings.local.json protegido pide la terminal", () => {
  const root = project();
  assert.throws(
    () =>
      writeAll(
        root,
        [
          { file: ".claude/settings.local.json", path: join(root, ".claude/settings.local.json"), before: null, after: "{}\n" },
          { file: ".cursor/sandbox.json", path: join(root, ".cursor/sandbox.json"), before: null, after: "{}\n" },
        ],
        failingFs("settings.local.json"),
      ),
    (e) => {
      assert.equal(e.code, 5);
      assert.match(e.message, /terminal/i);
      assert.ok(e.message.includes(OUTSIDE_SESSION) || /fuera de la sesión/.test(e.message));
      return true;
    },
  );
  assert.ok(!existsSync(join(root, ".claude/settings.local.json")));
  assert.ok(!existsSync(join(root, ".cursor/sandbox.json")));
  const leftovers = ["", ".claude", ".cursor"].flatMap((dir) => (existsSync(join(root, dir)) ? readdirSync(join(root, dir)) : []).filter((f) => f.endsWith(".tmp")));
  assert.deepEqual(leftovers, []);
});

// Bloque de OPENCODE_RULES tal como estaba antes de este cambio (versión de HEAD).
const OLD_OPENCODE_RULES = [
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
  { action: "shell", resource: "rm *", effect: "ask" },
  { action: "shell", resource: "git push *", effect: "ask" },
  { action: "shell", resource: "git push", effect: "ask" },
  { action: "shell", resource: "git reset --hard *", effect: "ask" },
  { action: "shell", resource: "git clean *", effect: "ask" },
];

// Patrón de regla: `*` es cualquier secuencia de caracteres (espacios incluidos); el resto es literal.
const patternMatches = (pattern, command) => {
  const source = pattern.split("*").map((part) => part.replace(/[.+?^${}()|[\]\\]/g, "\\$&")).join(".*");
  return new RegExp(`^${source}$`).test(command);
};

// Regla que gana para un comando: la última de la lista que coincide.
const winningRule = (rules, command) => {
  let winner = null;
  for (const rule of rules) if (rule.action === "shell" && patternMatches(rule.resource, command)) winner = rule;
  return winner;
};

const permissionsOf = (root) => json(root, "opencode.json").permissions;

test("opencode: los comandos del flujo terminan en allow", () => {
  const root = project({ tools: ["opencode"], gitignore: null });
  exec(root, ["apply"]);
  const rules = permissionsOf(root);
  const flow = [
    "git show-ref --verify refs/heads/main",
    "git symbolic-ref HEAD",
    "git cat-file -p HEAD",
    "git remote",
    "git remote get-url origin",
    "git read-tree HEAD",
    "git switch 364-fix-sandbox",
    "git worktree add ../wt 364-fix-sandbox",
    "git -C /ruta/proyecto status",
    "mktemp -d",
    "apm install",
    "apm approve",
    "opencode models",
  ];
  const notAllowed = flow.filter((cmd) => winningRule(rules, cmd)?.effect !== "allow");
  assert.deepEqual(notAllowed, [], `comandos del flujo que no ganan allow: ${notAllowed.join(", ")}`);
});

test("opencode: rm, git push, reset --hard y clean siguen en ask, también con git -C", () => {
  const root = project({ tools: ["opencode"], gitignore: null });
  exec(root, ["apply"]);
  const rules = permissionsOf(root);
  const sensitive = [
    "rm -rf build",
    "git push",
    "git push origin main",
    "git reset --hard",
    "git reset --hard HEAD~1",
    "git clean -fd",
    "git -C /ruta/proyecto push",
    "git -C /ruta/proyecto push origin main",
    "git -C /ruta/proyecto reset --hard HEAD~1",
    "git -C /ruta/proyecto clean -fd",
    "git -C /ruta/proyecto reset --hard",
    "git -C /ruta/proyecto clean",
  ];
  const notAsk = sensitive.filter((cmd) => winningRule(rules, cmd)?.effect !== "ask");
  assert.deepEqual(notAsk, [], `comandos sensibles que no ganan ask: ${notAsk.join(", ")}`);
});

test("opencode: un bloque antiguo se reordena delante y conserva la regla de la persona", () => {
  const root = project({ tools: ["opencode"], gitignore: null });
  const personal = { action: "shell", resource: "make *", effect: "allow" };
  write(root, "opencode.json", JSON.stringify({ permissions: [...OLD_OPENCODE_RULES, personal] }));
  exec(root, ["apply"]);
  const rules = permissionsOf(root);
  assert.deepEqual(rules.slice(0, OPENCODE_RULES.length), OPENCODE_RULES, "el bloque nuevo va delante, en el orden de OPENCODE_RULES");
  assert.deepEqual(rules.at(-1), personal, "la regla de la persona queda la última");
  assert.equal(rules.length, OPENCODE_RULES.length + 1, "sin duplicados del bloque antiguo");
  assert.equal(winningRule(rules, "git show-ref --verify refs/heads/main").effect, "allow", "la allow nueva no queda detrás de shell * en ask");
});

test("opencode: detect tras apply da igual y sin notes", () => {
  const root = project({ tools: ["opencode"], gitignore: null });
  exec(root, ["apply"]);
  const before = read(root, "opencode.json");
  const d = exec(root, ["detect"]);
  const file = d.files.find((f) => f.tool === "opencode");
  assert.equal(file.result, "igual");
  assert.deepEqual(file.notes, []);
  assert.equal(read(root, "opencode.json"), before, "detect no escribe");
});
