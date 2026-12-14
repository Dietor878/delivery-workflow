// Hook de reglas para Claude Code: por cada regla, entradas que pasan y entradas que se rechazan.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, existsSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const PACKAGE = join(root, "rules-guard-claude");
const SCRIPT = join(PACKAGE, ".apm/hooks/scripts/rules-guard.mjs");

const git = (cwd, ...args) => execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });

/** Repositorio con origin/HEAD → main y origin/staging con el `.delivery-workflow.yml` indicado. */
function makeRepo(mode, branch = "work") {
  const dir = mkdtempSync(join(tmpdir(), "rules-guard-"));
  git(dir, "init", "-q", "-b", "main");
  git(dir, "config", "user.email", "t@example.com");
  git(dir, "config", "user.name", "t");
  if (mode) writeFileSync(join(dir, ".delivery-workflow.yml"), `mode: ${mode}\n`);
  writeFileSync(join(dir, "a.txt"), "a\n");
  git(dir, "add", "-A");
  git(dir, "commit", "-q", "-m", "init");
  git(dir, "update-ref", "refs/remotes/origin/main", "HEAD");
  git(dir, "symbolic-ref", "refs/remotes/origin/HEAD", "refs/remotes/origin/main");
  git(dir, "update-ref", "refs/remotes/origin/staging", "HEAD");
  git(dir, "checkout", "-q", "-B", branch);
  return dir;
}

function run(input, cwd) {
  const result = spawnSync("node", [SCRIPT], { input: JSON.stringify({ cwd, ...input }), encoding: "utf8" });
  assert.equal(result.status, 0, result.stderr);
  const out = result.stdout.trim();
  if (!out) return { denied: false, reason: null, stderr: result.stderr };
  const decision = JSON.parse(out).hookSpecificOutput;
  assert.equal(decision.hookEventName, "PreToolUse");
  assert.equal(decision.permissionDecision, "deny");
  return { denied: true, reason: decision.permissionDecisionReason, stderr: result.stderr };
}

const bash = (command, extra = {}) => ({ tool_name: "Bash", tool_input: { command }, ...extra });
const sub = (type) => ({ agent_type: type, agent_id: "a1" });

const team = makeRepo("team");
const simple = makeRepo("simple");
const noMode = makeRepo(null);
test.after(() => {
  for (const dir of [team, simple, noMode]) rmSync(dir, { recursive: true, force: true });
});

function expect(cwd, passes, fails, rule) {
  for (const input of passes) assert.equal(run(input, cwd).denied, false, `debería pasar: ${JSON.stringify(input)}`);
  for (const input of fails) {
    const r = run(input, cwd);
    assert.equal(r.denied, true, `debería rechazarse: ${JSON.stringify(input)}`);
    assert.match(r.reason, new RegExp(`^${rule} ·`), `motivo de ${rule}: ${r.reason}`);
  }
}

test("r1_force_push", () => {
  expect(
    team,
    [bash("git push origin work"), bash("git push -u origin work"), bash("git -C . push origin work"), bash("git log --oneline -n 5"), bash('git commit -m "no use git push -f"'), bash("ls")],
    [
      bash("git push -f"),
      bash("git push --force origin work"),
      bash("git push --force-with-lease origin work"),
      bash("git push --force-with-lease=work origin work"),
      bash("git push --force-if-includes origin work"),
      bash("git push origin +work"),
      bash("git push origin +HEAD:work"),
      bash("git push -fu origin work"),
      bash("git -C dir push -f"),
      bash("git -c push.default=simple -C dir push -f origin work"),
      bash("git status && git push --force origin work"),
      bash("git status; git push -f"),
      bash("git fetch | git push -f"),
      bash("git fetch\ngit push -f"),
      bash('bash -c "git push -f"'),
      bash("GIT_TERMINAL_PROMPT=0 git push -f"),
    ],
    "R1",
  );
  assert.match(run(bash("git push -f"), team).reason, /launch-push/);
});

test("r2_sin_saltarse_los_hooks", () => {
  expect(
    team,
    [bash('git commit -m "x"'), bash("git log -n 3"), bash("git commit -m 'use --no-verify'"), bash("git push origin work")],
    [
      bash('git commit --no-verify -m "x"'),
      bash("git push --no-verify"),
      bash("git rebase --no-verify main"),
      bash('git commit -n -m "x"'),
      bash('git commit -nm "x"'),
      bash('git -C dir commit -n -m "x"'),
      bash('git add a && git commit --no-verify -m "x"'),
    ],
    "R2",
  );
  assert.match(run(bash("git commit -n"), team).reason, /no se saltan/);
});

test("r3_solo_ficheros_nombrados", () => {
  expect(
    team,
    [bash("git add a.txt b.txt"), bash("git add src/app.mjs"), bash("git add -p a.txt"), bash('git commit -m "x"'), bash("git commit --amend --no-edit"), bash("git status --short")],
    [
      bash("git add -A"),
      bash("git add --all"),
      bash("git add ."),
      bash("git add ./"),
      bash("git add :/"),
      bash("git add -- ."),
      bash("git add -f -A"),
      bash("git -C dir add ."),
      bash('git commit -a -m "x"'),
      bash('git commit -am "x"'),
      bash('git commit --all -m "x"'),
      bash('git add a.txt && git commit -am "x"'),
    ],
    "R3",
  );
  assert.match(run(bash("git add -A"), team).reason, /commit-changes/);
});

test("r4_el_merge_lo_hace_la_persona", () => {
  const merges = [bash("gh pr merge 12"), bash("gh pr merge 12 --squash"), bash("glab mr merge 3"), bash('bash ".apm/skills/x/scripts/gh.sh" pr merge 12'), bash("./gh.sh pr merge 12"), bash("gh pr view 12 && gh pr merge 12")];
  const okAlways = [bash("gh pr view 12"), bash("gh pr create --draft"), bash("glab mr view 3"), bash("git push origin work"), bash("git push -u origin work"), bash("git push"), bash("git fetch origin main")];
  for (const cwd of [team, simple]) expect(cwd, okAlways, [...merges, bash("git push origin main"), bash("git push origin HEAD:main"), bash("git push origin work:main"), bash("git push origin refs/heads/main"), bash("git -C . push origin main")], "R4");

  // staging: se bloquea en team y pasa en simple.
  const toStaging = [bash("git push origin staging"), bash("git push origin HEAD:staging"), bash("git push origin work:staging")];
  expect(team, [], toStaging, "R4");
  expect(simple, toStaging, [], "R4");
  // Sin .delivery-workflow.yml el modo es team.
  expect(noMode, [], toStaging, "R4");

  // Sin refspec, cuenta la rama actual.
  const onStaging = makeRepo("team", "staging");
  const onMain = makeRepo("simple", "main");
  try {
    expect(onStaging, [], [bash("git push"), bash("git push origin")], "R4");
    expect(onMain, [], [bash("git push"), bash("git push origin")], "R4");
  } finally {
    rmSync(onStaging, { recursive: true, force: true });
    rmSync(onMain, { recursive: true, force: true });
  }
  const simpleStaging = makeRepo("simple", "staging");
  try {
    expect(simpleStaging, [bash("git push"), bash("git push origin staging")], [], "R4");
  } finally {
    rmSync(simpleStaging, { recursive: true, force: true });
  }
  assert.match(run(bash("gh pr merge 1"), team).reason, /launch-push/);
});

test("r5_el_env_no_se_lee_ni_se_sube", () => {
  const read = (file_path) => ({ tool_name: "Read", tool_input: { file_path } });
  const edit = (file_path) => ({ tool_name: "Edit", tool_input: { file_path, old_string: "a", new_string: "b" } });
  const write = (file_path) => ({ tool_name: "Write", tool_input: { file_path, content: "x" } });
  expect(
    team,
    [
      read("/p/.env.example"),
      read("/p/.env.sample"),
      read("/p/.env.template"),
      read("/p/config/.env.local.example"),
      read("/p/README.md"),
      edit("/p/.env.example"),
      write("/p/.environment"),
      bash("cat .env.example"),
      bash("grep KEY .env.sample"),
      bash("git add .env.example"),
      bash("ls -la"),
      bash("ls environment"),
    ],
    [
      read("/p/.env"),
      read(".env"),
      read("/p/sub/dir/.env"),
      edit("/p/.env"),
      write("/p/apps/web/.env"),
      bash("cat .env"),
      bash("head -n 3 .env"),
      bash("tail -f ./.env"),
      bash("less sub/.env"),
      bash("grep TOKEN .env"),
      bash("grep -rn KEY /p/.env"),
      bash("source .env"),
      bash(". ./.env"),
      bash("git add .env"),
      bash("git add -f .env"),
      bash("git add a.txt .env"),
      bash("git -C dir add .env"),
      bash("ls && cat .env"),
      bash("cat .env | head"),
    ],
    "R5",
  );
  assert.match(run(read("/p/.env"), team).reason, /nunca el valor/);
});

test("r6_el_orquestador_no_espera_con_ordenes_vacias", () => {
  expect(
    team,
    [
      bash("sleep 30", sub("code-tester")),
      bash("true", sub("code-developer")),
      bash("echo hola", sub("concept-developer")),
      bash("sleep 5 && gh pr view 1"),
      bash("echo hi > out.txt"),
      bash("echo hi | tee out.txt"),
      bash("git status"),
      bash("ls"),
      bash("sleep 5; node script.mjs"),
      bash('echo "sleep" && git fetch'),
    ],
    [bash("sleep 30"), bash("sleep 1.5"), bash("true"), bash(":"), bash("echo esperando"), bash("echo 'waiting for the agent'"), bash("sleep 5 && echo ok"), bash("true; sleep 2")],
    "R6",
  );
  assert.match(run(bash("sleep 3"), team).reason, /aviso del subagente/);
});

const BLOCK = "Issue: 384\nHuella: 1a2b3c\nRonda: 1\nTask: TASK-01";
const agent = (subagent_type, prompt, tool_name = "Agent") => ({ tool_name, tool_input: { subagent_type, prompt, description: "d" } });

test("r7_el_encargo_lleva_el_bloque_fijo", () => {
  const withReport = `${BLOCK}\nReporte: /tmp/delivery-384-r1-2.1/code-developer.md\nHaz la task.`;
  expect(
    team,
    [
      agent("code-developer", withReport),
      agent("code-tester", withReport),
      agent("concept-developer", `Issue: 384\nHuella: abc\nRonda: 0\nTask: TASK-02 TASK-03\nReporte: /tmp/x.md`),
      agent("concept-tester", `Issue: 384\nHuella: abc\nRonda: cierre\nTask: -\nReporte: /tmp/x.md`),
      agent("legal-advisor", `${BLOCK}\nConsulta legal.`),
      agent("legal-advisor", "Issue: 1\nHuella: ff\nRonda: cierre\nTask: -\nSin reporte"),
      agent("code-developer", `\n${withReport}`),
      agent("code-developer", withReport, "Task"),
      agent("delivery-workflow:code-developer", withReport),
      agent("Explore", "busca algo"),
      agent("general-purpose", "sin bloque"),
      agent("pr-reviewer", "sin bloque"),
    ],
    [
      agent("code-developer", "Implementa la task."),
      agent("code-developer", `${BLOCK}\nHaz la task.`),
      agent("code-tester", `${BLOCK}\nHaz la task.`),
      agent("concept-developer", `${BLOCK}\nHaz la task.`),
      agent("concept-tester", `${BLOCK}\nHaz la task.`),
      agent("code-developer", "Huella: ab\nRonda: 1\nTask: TASK-01\nReporte: /tmp/x.md"),
      agent("code-developer", "Issue: 384\nRonda: 1\nTask: TASK-01\nReporte: /tmp/x.md"),
      agent("code-developer", "Issue: 384\nHuella: ab\nTask: TASK-01\nReporte: /tmp/x.md"),
      agent("code-developer", "Issue: 384\nHuella: ab\nRonda: 1\nReporte: /tmp/x.md"),
      agent("code-developer", "Issue: 384\nHuella: ZZ\nRonda: 1\nTask: TASK-01\nReporte: /tmp/x.md"),
      agent("code-developer", "Issue: 384\nHuella: ab\nRonda: 10\nTask: TASK-01\nReporte: /tmp/x.md"),
      agent("code-developer", "Issue: 384\nHuella: ab\nRonda: 1\nTask: TASK-1\nReporte: /tmp/x.md"),
      agent("code-developer", `Antes de nada, lee esto.\n${withReport}`),
      agent("legal-advisor", "Resuelve esta consulta legal."),
      agent("legal-advisor", "Issue: 384\nHuella: ab\nRonda: 1\nReporte: /tmp/x.md"),
      agent("code-tester", "sin bloque", "Task"),
    ],
    "R7",
  );
  const missing = run(agent("code-developer", "Issue: 384\nRonda: 1\nTask: TASK-01\nReporte: /tmp/x.md"), team).reason;
  assert.match(missing, /`Huella:`/);
  assert.match(missing, /Formato del encargo/);
  assert.match(run(agent("code-tester", `${BLOCK}\nHaz.`), team).reason, /`Reporte: <ruta>`/);
});

test("r8_code_developer_no_toca_la_documentacion", () => {
  const edit = (file_path, extra) => ({ tool_name: "Edit", tool_input: { file_path, old_string: "a", new_string: "b" }, ...extra });
  const write = (file_path, extra) => ({ tool_name: "Write", tool_input: { file_path, content: "x" }, ...extra });
  const at = (file) => join(team, file);
  const dev = sub("code-developer");
  expect(
    team,
    [
      // El mismo cambio en el chat principal pasa.
      edit(at("README.md")),
      write(at("docs/ARCHITECTURE.md")),
      edit(at("AGENTS.md")),
      edit(at("CLAUDE.md")),
      // code-developer en código, tests y ficheros que solo se llaman parecido.
      edit(at("src/app.mjs"), dev),
      write(at("tests/app.test.mjs"), dev),
      edit(at("src/docs/helper.mjs"), dev),
      edit(at("README.md.bak"), dev),
      edit(at("docs.md"), dev),
      edit("/otro/proyecto/README.md", dev),
      // Otros agentes sí pueden.
      edit(at("README.md"), sub("concept-developer")),
      write(at("docs/spec.md"), sub("concept-developer")),
      edit(at("README.md"), sub("code-tester")),
      // Leer no es editar.
      { tool_name: "Read", tool_input: { file_path: at("README.md") }, ...dev },
    ],
    [
      edit(at("README.md"), dev),
      edit(at("AGENTS.md"), dev),
      edit(at("CLAUDE.md"), dev),
      write(at("docs/ARCHITECTURE.md"), dev),
      write(at("docs/sub/dir/nuevo.md"), dev),
      edit("README.md", dev),
      edit("./docs/security.md", dev),
      edit(at("docs/../README.md"), dev),
      edit(at("README.md"), sub("delivery-workflow:code-developer")),
      { tool_name: "MultiEdit", tool_input: { file_path: at("docs/x.md"), edits: [] }, ...dev },
    ],
    "R8",
  );
  assert.match(run(edit(at("README.md"), dev), team).reason, /concept-developer/);
});

test("el_hook_deja_pasar_si_falla_por_un_error_propio", () => {
  for (const input of ["no es json", "", "{"]) {
    const r = spawnSync("node", [SCRIPT], { input, encoding: "utf8" });
    assert.equal(r.status, 0);
    assert.equal(r.stdout, "");
    if (input) assert.match(r.stderr, /rules-guard/);
  }
  // Una llamada sin tool_input ni cwd tampoco rompe nada.
  const r = spawnSync("node", [SCRIPT], { input: JSON.stringify({ tool_name: "Bash" }), encoding: "utf8" });
  assert.equal(r.status, 0);
  assert.equal(r.stdout, "");
  // Una regla que lanza se ignora, se avisa por stderr y las demás siguen.
  const dir = mkdtempSync(join(tmpdir(), "rules-guard-broken-"));
  try {
    const copy = join(dir, "scripts");
    mkdirSync(join(copy, "rules"), { recursive: true });
    mkdirSync(join(copy, "lib"), { recursive: true });
    for (const f of ["rules-guard.mjs", "lib/shell.mjs"]) writeFileSync(join(copy, f), readFileSync(join(PACKAGE, ".apm/hooks/scripts", f)));
    writeFileSync(join(copy, "rules/boom.mjs"), 'export const id = "X"; export const check = () => { throw new Error("boom"); };\n');
    writeFileSync(join(copy, "rules/deny.mjs"), 'export const id = "Y"; export const check = () => "R9 · prueba";\n');
    const driver = join(dir, "driver.mjs");
    writeFileSync(
      driver,
      `import { evaluate } from "${join(copy, "rules-guard.mjs").replaceAll("\\", "/")}";\nconst errors = [];\nconst reason = await evaluate({ tool_name: "Bash", tool_input: { command: "ls" } }, ["boom.mjs", "deny.mjs"], (m) => errors.push(m));\nconsole.log(JSON.stringify({ reason, errors: errors.length }));\n`,
    );
    const out = JSON.parse(execFileSync("node", [driver], { encoding: "utf8" }));
    assert.deepEqual(out, { reason: "R9 · prueba", errors: 1 });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("el_paquete_registra_el_hook_pre_tool_use_de_claude", () => {
  const manifest = readFileSync(join(root, "apm.yml"), "utf8");
  assert.match(manifest, /^ {4}- \.\/rules-guard-claude$/m);
  assert.match(readFileSync(join(PACKAGE, "apm.yml"), "utf8"), /^targets: \[claude\]$/m);

  const hooks = JSON.parse(readFileSync(join(PACKAGE, ".apm/hooks/rules-guard.json"), "utf8")).hooks;
  assert.deepEqual(Object.keys(hooks), ["PreToolUse"]);
  const [entry] = hooks.PreToolUse;
  for (const tool of ["Bash", "Read", "Edit", "Write", "Agent", "Task"]) assert.ok(entry.matcher.split("|").includes(tool), `el matcher cubre ${tool}`);
  assert.equal(entry.hooks[0].command, "node ./scripts/rules-guard.mjs");

  // Una sola copia del script, una regla por fichero y todas en la lista.
  const text = readFileSync(SCRIPT, "utf8");
  const listed = [...text.matchAll(/^ {2}"(r[1-8]-[a-z-]+\.mjs)",$/gm)].map((m) => m[1]);
  assert.equal(listed.length, 8);
  for (const file of listed) assert.ok(existsSync(join(PACKAGE, ".apm/hooks/scripts/rules", file)), file);
  assert.deepEqual(
    execFileSync("git", ["ls-files", "--", "*rules-guard.mjs"], { cwd: root, encoding: "utf8" }).trim().split("\n"),
    ["rules-guard-claude/.apm/hooks/scripts/rules-guard.mjs"],
  );
});
