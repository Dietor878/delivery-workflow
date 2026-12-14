// Tests de la skill setup-sonarqube: gh falso, probe falso y binarios falsos en PATH.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { chmodSync, existsSync, mkdtempSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  ASSETS_DIR,
  CLOUD_URL,
  DOCKER_IMAGE,
  HOST_URL_VAR,
  PROPERTIES_REL,
  SetupSonarQubeError,
  SONAR_TOKEN_VAR,
  VIAS,
  WORKFLOW_NAME,
  WORKFLOW_REL,
  fileState,
  loadEnv,
  marker,
  parseArgs,
  parseEnv,
  parseJavaVersion,
  parseProperties,
  render,
  remoteRepository,
  run,
  snapshotHeader,
  validateBranch,
  validateHostUrl,
  validateOrganization,
  validateProjectKey,
  viasState,
} from "../.apm/skills/setup-sonarqube/scripts/setup-sonarqube.mjs";

const SKILL = new URL("../.apm/skills/setup-sonarqube/", import.meta.url);
const read = (rel) => readFileSync(new URL(rel, SKILL), "utf8");
const WF = join(".github", "workflows");
const exists = (path) => {
  try {
    readFileSync(path);
    return true;
  } catch {
    return false;
  }
};
const walk = (root) => readdirSync(root, { recursive: true }).filter((f) => !f.startsWith(".git")).sort();
const byPath = (files) => Object.fromEntries(files.map((f) => [f.path, f.result ?? f.state]));

const FORGE = "ghp_proyecto";
const TOKEN = "sqp-token-de-sonar-MUY-secreto-456";
const defaultEnv = `FORGE_TOKEN=${FORGE}\nSONAR_TOKEN=${TOKEN}\n`;

// Un proyecto desechable con git y el remoto indicado.
function project({ remote = "https://github.com/acme/app.git", env } = {}) {
  const root = mkdtempSync(join(tmpdir(), "ssq-"));
  execFileSync("git", ["init", "-q"], { cwd: root });
  if (remote) execFileSync("git", ["remote", "add", "origin", remote], { cwd: root });
  if (env !== undefined) writeFileSync(join(root, ".env"), env);
  return root;
}

// gh doble con ramas y secretos. Registra cada llamada.
function fakeGh({ branches = ["main", "staging"], secrets = [], failOn = null } = {}) {
  const st = { branches: new Set(branches), secrets: new Set(secrets) };
  const calls = [];
  const exec = async (args, opts = {}) => {
    calls.push({ args, input: opts.input, env: opts.env });
    if (failOn) {
      const msg = failOn(args);
      if (msg) throw Object.assign(new SetupSonarQubeError(msg, 4), { stderr: msg });
    }
    const [a, b] = args;
    if (a === "repo" && b === "view") return JSON.stringify({ nameWithOwner: "acme/app", defaultBranchRef: { name: "main" } });
    if (a === "api" && b.startsWith("repos/acme/app/branches/")) {
      if (st.branches.has(decodeURIComponent(b.split("/").pop()))) return "";
      throw Object.assign(new SetupSonarQubeError("HTTP 404: Not Found", 4), { stderr: "HTTP 404: Not Found" });
    }
    if (a === "secret" && b === "list") return JSON.stringify([...st.secrets].map((name) => ({ name })));
    if (a === "secret" && b === "set") return void st.secrets.add(args[2]) ?? "";
    throw new Error(`llamada inesperada: ${args.join(" ")}`);
  };
  return { exec, calls, st };
}

// probe doble: {ok, stdout, stderr, missing} por binario, como defaultProbe.
function fakeProbe({ docker = false, nodeOk = true, java = null, cli = false } = {}) {
  return async (cmd) => {
    if (cmd === "docker") return docker === "missing" ? { ok: false, stdout: "", stderr: "", missing: true } : { ok: docker, stdout: "", stderr: "" };
    if (cmd === "node") return { ok: nodeOk, stdout: nodeOk ? "v26.0.0\n" : "", stderr: "" };
    if (cmd === "java") return java === null ? { ok: false, stdout: "", stderr: "", missing: true } : { ok: true, stdout: "", stderr: `openjdk version "${java}" 2025-01-21\n` };
    if (cmd === "sonar-scanner") return { ok: cli, stdout: cli ? "SonarQube Scanner 7.0\n" : "", stderr: "" };
    throw new Error(`binario inesperado: ${cmd}`);
  };
}

// fetch doble: registra cada llamada y responde según la ruta.
function fakeFetch({ valid = true, projectStatus = 200, fail = false } = {}) {
  const urls = [];
  const fn = async (url, opts = {}) => {
    urls.push({ url, auth: opts?.headers?.Authorization });
    if (fail) throw new Error("fetch falló");
    if (url.includes("/api/authentication/validate")) return { status: valid ? 200 : 401, json: async () => (valid ? { valid: true } : { errors: [] }) };
    if (url.includes("/api/components/show")) return { status: projectStatus, json: async () => (projectStatus === 200 ? { component: { key: "acme_app" } } : { errors: [] }) };
    throw new Error(`URL inesperada: ${url}`);
  };
  return { fn, urls };
}

// Scanner doble: registra cmd, args y entorno; puede fallar.
function fakeScan({ fail = null } = {}) {
  const runs = [];
  const exec = async (cmd, args, opts = {}) => {
    runs.push({ cmd, args, env: opts.env, cwd: opts.cwd });
    if (fail) {
      const e = new Error(fail.message);
      e.stderr = fail.stderr ?? "";
      e.stdout = "";
      throw e;
    }
    return { stdout: "ok", stderr: "" };
  };
  return { exec, runs };
}

const probeTodo = fakeProbe({ docker: true, java: "17.0.2", cli: true });
const applyArgs = ["--project-key", "acme_app", "--organization", "acme"];
const apply = (root, g, extra = [], opts = {}) =>
  run(["apply", "--root", root, ...applyArgs, ...extra], { exec: g.exec, probe: probeTodo, ...opts });

// --- Unitarios ---

test("parseArgs lee la orden y las opciones y rechaza lo que no vale", () => {
  const o = parseArgs(["apply", "--root", "/x", "--base", "staging", "--project-key", "acme_app", "--organization", "acme", "--via", "docker", "--skip-snapshot"]);
  assert.deepEqual(o, { command: "apply", root: "/x", base: "staging", projectKey: "acme_app", organization: "acme", hostUrl: null, via: "docker", skipSnapshot: true });
  const d = parseArgs(["detect"]);
  assert.deepEqual(d, { command: "detect", root: null, base: null, projectKey: null, organization: null, hostUrl: null, via: null, skipSnapshot: false });
  assert.throws(() => parseArgs(["apply", "--via", "apk"]), (e) => e instanceof SetupSonarQubeError && e.code === 2 && /docker, npx, cli/.test(e.message));
  assert.throws(() => parseArgs(["apply", "--project-key"]), (e) => e.code === 2 && /necesita un valor/.test(e.message));
  assert.throws(() => parseArgs(["detect", "--otro"]), (e) => e.code === 2 && /Argumento desconocido/.test(e.message));
});

test("parseEnv lee comillas, export y comentarios; loadEnv devuelve solo lo suyo", () => {
  const v = parseEnv(['A=1', 'export B="dos # no"', "C='tres'", "D=cuatro # nota", "E=", "1X=no"].join("\r\n"));
  assert.deepEqual(v, { A: "1", B: "dos # no", C: "tres", D: "cuatro" });
  const sin = loadEnv(project());
  assert.deepEqual(sin, { exists: false, forgeToken: null, sonarToken: null, hostUrl: null });
  const con = loadEnv(project({ env: `FORGE_TOKEN=${FORGE}\nSONAR_TOKEN=${TOKEN}\nSONAR_HOST_URL=https://sq.example.io\nOTRA=1\n` }));
  assert.deepEqual(con, { exists: true, forgeToken: FORGE, sonarToken: TOKEN, hostUrl: "https://sq.example.io" });
  const respaldo = loadEnv(project({ env: `GITHUB_TOKEN=${FORGE}\n` }));
  assert.equal(respaldo.forgeToken, FORGE, "GITHUB_TOKEN vale de respaldo");
});

test("marker y fileState: marca de la primera línea con el hash del resto", () => {
  const body = "a: 1\n";
  assert.match(marker(body), /^# setup-sonarqube sha256=[0-9a-f]{64}$/);
  assert.match(marker(body, "x.mjs"), /^\/\/ setup-sonarqube/);
  const out = render("key: {{PROJECT_KEY}}\nexpr: ${{ github.sha }}\nlibre: {{OTRO}}\n", { PROJECT_KEY: "acme_app" }, "sonar-project.properties");
  const [first, ...rest] = out.split("\n");
  assert.equal(first, marker(rest.join("\n"), "sonar-project.properties"));
  assert.match(out, /key: acme_app\nexpr: \$\{\{ github\.sha \}\}\nlibre: \{\{OTRO\}\}/);
  // Un marcador vacío en su línea la quita entera: así salen y entran las líneas de Cloud y Server.
  const cloud = render("a: 1\n{{ORGANIZATION_LINE}}\nb: 2\n", { ORGANIZATION_LINE: "" }, "sonar-project.properties");
  assert.match(cloud, /a: 1\nb: 2\n/);
  assert.equal(fileState(null), "ausente");
  assert.equal(fileState(out), "igual");
  assert.equal(fileState("x: main\n"), "editado");
  assert.equal(fileState(out.replace("acme_app", "otra")), "editado");
  assert.equal(fileState(out.replace(/sha256=[0-9a-f]/, "sha256=z")), "editado");
  assert.equal(fileState(out.replace(/\n/, "\r\n")), "igual");
});

test("las validaciones rechazan con código 2 lo que no vale (CB-08)", () => {
  for (const bad of ["", "-x", "a b", "a;b", "cla ve", "¡clave!"]) assert.throws(() => validateProjectKey(bad), (e) => e.code === 2, JSON.stringify(bad));
  assert.equal(validateProjectKey("acme_app"), "acme_app");
  assert.equal(validateProjectKey("a:b-c.d_1"), "a:b-c.d_1");
  for (const bad of ["-x", "a b", "áboo", "org;1"]) assert.throws(() => validateOrganization(bad), (e) => e.code === 2, JSON.stringify(bad));
  assert.equal(validateOrganization("acme-org_1"), "acme-org_1");
  for (const bad of ["sin-esquema", "https://con espacio", 'https://x"y']) assert.throws(() => validateHostUrl(bad), (e) => e.code === 2, JSON.stringify(bad));
  assert.equal(validateHostUrl("https://sq.example.io///"), "https://sq.example.io");
  for (const bad of ["a b", "x..y", "a//b", "-x", "x/", "x.lock"]) assert.throws(() => validateBranch(bad), (e) => e.code === 2, JSON.stringify(bad));
  assert.equal(validateBranch("staging"), "staging");
});

test("remoteRepository acepta remotos de GitHub y rechaza el resto o su ausencia (CB-04)", async () => {
  for (const url of ["https://github.com/acme/app.git", "https://github.com/acme/app", "https://user@github.com/acme/app.git", "git@github.com:acme/app.git", "ssh://git@github.com/acme/app.git"]) {
    assert.equal(await remoteRepository(project({ remote: url })), "acme/app", url);
  }
  await assert.rejects(remoteRepository(project({ remote: "https://gitlab.com/acme/app.git" })), (e) => e.code === 3 && /no es de GitHub/.test(e.message));
  await assert.rejects(remoteRepository(project({ remote: null })), (e) => e.code === 3 && /No hay remoto origin/.test(e.message));
});

test("viasState devuelve siempre las tres vías con su estado, su motivo y qué implica", async () => {
  const todo = await viasState(fakeProbe({ docker: true, java: "21.0.1", cli: true }));
  assert.deepEqual(todo.map((v) => v.via), VIAS);
  assert.ok(todo.every((v) => v.lista && v.motivo === null && v.implica.length > 0));
  const nada = await viasState(fakeProbe({ docker: "missing", nodeOk: false, java: null, cli: false }));
  assert.deepEqual(nada.map((v) => v.via), VIAS);
  assert.ok(nada.every((v) => !v.lista && v.motivo !== null && v.implica.length > 0));
  assert.match(nada[0].motivo, /Docker no está instalado/);
  assert.match(nada[1].motivo, /Falta Node en PATH/);
  assert.match(nada[2].motivo, /La CLI sonar-scanner no está en PATH/);
  // El daemon abajo y Java viejo (el formato «1.8.0_x» cuenta como 8).
  assert.equal(parseJavaVersion('openjdk version "1.8.0_402"'), 8);
  const apagado = await viasState(fakeProbe({ docker: false, java: "1.8.0_402", cli: false }));
  assert.match(apagado[0].motivo, /daemon de Docker no responde/);
  assert.match(apagado[1].motivo, /Hay Java 8 y el scanner npm necesita Java 17 o más/);
});

test("snapshotHeader trae el comando repetible de la vía, sin rutas del paquete ni del agente (Escenario 7)", () => {
  const h = snapshotHeader("docker", CLOUD_URL);
  assert.match(h, /vía Docker/);
  assert.match(h, new RegExp(`docker run --rm -v "\\$PWD:/usr/src" -e SONAR_TOKEN -e SONAR_HOST_URL ${DOCKER_IMAGE.replace(/\//g, "\\/")}`));
  assert.match(h, /SONAR_HOST_URL=https:\/\/sonarcloud\.io/);
  assert.ok(!h.includes(".apm") && !h.includes("delivery-workflow") && !h.includes("agente"));
  const tres = snapshotHeader(null, CLOUD_URL);
  for (const cmd of ["docker run", "npx --yes @sonar/scan", "sonar-scanner"]) assert.ok(tres.includes(cmd), cmd);
  assert.ok(!tres.includes("vía Docker:"), "sin vía elegida, la cabecera no fija una sola");
});

test("parseProperties ignora comentarios y lee clave=valor", () => {
  const v = parseProperties("# cabecera\nsonar.projectKey=acme_app\nsonar.organization=acme\n! otro comentario\nsonar.sources=.\n");
  assert.deepEqual(v, { "sonar.projectKey": "acme_app", "sonar.organization": "acme", "sonar.sources": "." });
});

// --- Plantillas ---

test("las plantillas traen los marcadores conocidos, la action a su SHA completo y los permisos mínimos", () => {
  const properties = read(`assets/${PROPERTIES_REL}`);
  const workflow = read(`assets/workflows/${WORKFLOW_NAME}`);
  for (const m of workflow.matchAll(/uses:\s*([^\s#]+)/g)) assert.match(m[1], /@[0-9a-f]{40}$/, `${m[1]} sin SHA completo`);
  assert.doesNotMatch(workflow, /pull_request_target/);
  assert.match(workflow, /^permissions:/m);
  assert.match(properties, /sonar\.exclusions=\.env,/);
  for (const dir of ["node_modules", "dist", "build", "coverage", ".next", "out"]) assert.ok(properties.includes(`${dir}/**`), dir);
  const knownProperties = new Set(["SNAPSHOT_HEADER", "PROJECT_KEY", "ORGANIZATION_LINE"]);
  for (const m of properties.matchAll(/\{\{([A-Z_]+)\}\}/g)) assert.ok(knownProperties.has(m[1]), m[0]);
  const knownWorkflow = new Set(["BASE_BRANCH", "HOST_URL_LINE"]);
  for (const m of workflow.matchAll(/\{\{([A-Z_]+)\}\}/g)) assert.ok(knownWorkflow.has(m[1]), m[0]);
  // Cada marcador de la rama base va entre comillas.
  for (const m of workflow.matchAll(/(.)\{\{BASE_BRANCH\}\}(.)/g)) assert.deepEqual([m[1], m[2]], ['"', '"']);
  assert.ok(existsSync(new URL("references/local-analysis.md", SKILL)), "falta references/local-analysis.md");
  const page = read("references/local-analysis.md");
  for (const cmd of ["docker run", "npx --yes @sonar/scan", "sonar-scanner"]) assert.ok(page.includes(cmd), cmd);
});

// --- detect ---

test("detect informa de todo sin escribir y sin valores de secretos (Escenario 1)", async () => {
  const root = project({ env: defaultEnv });
  writeFileSync(join(root, PROPERTIES_REL), render("sonar.projectKey=x\n", {}, PROPERTIES_REL));
  mkdirSync(join(root, WF), { recursive: true });
  writeFileSync(join(root, WORKFLOW_REL), "# mío, editado a mano\n");
  const g = fakeGh({ secrets: [SONAR_TOKEN_VAR] });
  const antes = walk(root);
  const out = await run(["detect", "--root", root], { exec: g.exec, probe: probeTodo });
  assert.deepEqual(walk(root), antes, "detect no escribe");
  const r = JSON.parse(out);
  assert.equal(r.repository, "acme/app");
  assert.equal(r.defaultBranch, "main");
  assert.equal(r.gh.available, true);
  assert.deepEqual(r.envFile, { exists: true, sonarTokenInEnv: true, envInGitignore: false });
  assert.deepEqual(byPath(r.files), { [PROPERTIES_REL]: "igual", [WORKFLOW_REL]: "editado" });
  assert.deepEqual(r.secret, { name: SONAR_TOKEN_VAR, enRepo: true });
  assert.equal(r.vias.length, 3);
  assert.deepEqual(r.vias.map((v) => v.via), VIAS);
  assert.ok(r.vias.every((v) => v.lista && typeof v.implica === "string"));
  // El .env está fuera de .gitignore: detect lo avisa (CB-01).
  assert.equal(r.envFile.envInGitignore, false);
  writeFileSync(join(root, ".gitignore"), ".env\n");
  const r2 = JSON.parse(await run(["detect", "--root", root], { exec: g.exec, probe: probeTodo }));
  assert.equal(r2.envFile.envInGitignore, true);
  // El token nunca aparece en la salida ni en los argumentos de gh.
  for (const secreto of [TOKEN, FORGE]) assert.ok(!out.includes(secreto), secreto);
  assert.ok(g.calls.length > 0 && g.calls.every((c) => c.env.GH_TOKEN === FORGE && !c.args.join(" ").includes(FORGE)));
  assert.ok(g.calls.every((c) => c.args[1] !== "set"), "solo lecturas");
});

test("detect sin FORGE_TOKEN o con gh roto da el motivo y no llama a gh", async () => {
  for (const env of [undefined, "OTRA=1\n"]) {
    const root = project({ env });
    const g = fakeGh();
    const r = JSON.parse(await run(["detect", "--root", root], { exec: g.exec, probe: probeTodo }));
    assert.equal(r.gh.available, false);
    assert.match(r.gh.reason, /Falta el \.env|no tiene FORGE_TOKEN/);
    assert.equal(g.calls.length, 0);
  }
  const roto = project({ env: defaultEnv });
  const r = JSON.parse(await run(["detect", "--root", roto], { exec: async () => { throw new SetupSonarQubeError("HTTP 500: Server Error", 4); }, probe: probeTodo }));
  assert.match(r.gh.reason, /gh no responde/);
  const ausente = JSON.parse(await run(["detect", "--root", roto], { exec: async () => { throw Object.assign(new SetupSonarQubeError("gh no está instalado.", 4), { missing: true }); }, probe: probeTodo }));
  assert.match(ausente.gh.reason, /gh no está instalado/);
});

test("detect con 403 informa de que falta permiso de administración (CB-03)", async () => {
  const root = project({ env: defaultEnv });
  const g = fakeGh({ failOn: (args) => (args[0] === "repo" ? "HTTP 403: Must have admin rights to Repository." : null) });
  const r = JSON.parse(await run(["detect", "--root", root], { exec: g.exec, probe: probeTodo }));
  assert.equal(r.gh.available, false);
  assert.match(r.gh.reason, /permiso de administración/);
  assert.equal(r.secret.enRepo, null, "sin el secreto consultado no se inventa el estado");
});

test("detect con remoto que no es de GitHub falla con código 3 (CB-04)", async () => {
  for (const remote of ["https://gitlab.com/acme/app.git", "https://bitbucket.org/acme/app.git", null]) {
    const root = project({ remote, env: defaultEnv });
    const g = fakeGh();
    await assert.rejects(run(["detect", "--root", root], { exec: g.exec, probe: probeTodo }), (e) => e.code === 3 && /no es de GitHub|No hay remoto/.test(e.message));
    assert.equal(g.calls.length, 0);
  }
  await assert.rejects(run([], { exec: fakeGh().exec }), (e) => e.code === 2 && /Uso:/.test(e.message));
  await assert.rejects(run(["nada"], { exec: fakeGh().exec }), (e) => e.code === 2 && /Uso:/.test(e.message));
});

// --- apply ---

test("apply en Cloud escribe properties, workflow y secreto (Escenario 2)", async () => {
  const root = project({ env: defaultEnv });
  const g = fakeGh();
  const out = await apply(root, g);
  const r = JSON.parse(out);
  assert.equal(r.repository, "acme/app");
  assert.equal(r.defaultBranch, "main");
  assert.equal(r.baseBranch, "staging", "staging existe: es la base por defecto");
  assert.equal(r.mode, "cloud");
  assert.equal(r.hostUrl, CLOUD_URL);
  assert.equal(r.organization, "acme");
  assert.deepEqual(r.warnings, []);
  assert.deepEqual(byPath(r.files), { [PROPERTIES_REL]: "creado", [WORKFLOW_REL]: "creado" });
  assert.deepEqual(r.secret, { name: SONAR_TOKEN_VAR, result: "creado" });
  assert.equal(g.st.secrets.has(SONAR_TOKEN_VAR), true);
  assert.equal(r.snapshot.estado, "pendiente");
  assert.equal(r.snapshot.motivo, null);
  assert.equal(r.snapshot.vias.length, 3);
  // Properties con la marca, la clave, la organización, las exclusiones y la cabecera del comando.
  const properties = readFileSync(join(root, PROPERTIES_REL), "utf8");
  assert.equal(fileState(properties), "igual");
  assert.match(properties, /sonar\.projectKey=acme_app\n/);
  assert.match(properties, /sonar\.organization=acme\n/);
  assert.match(properties, /sonar\.exclusions=\.env,/);
  assert.match(properties, /# Instantánea local de SonarQube/);
  assert.ok(!properties.includes(".apm") && !properties.includes("delivery-workflow"));
  // Workflow con la marca, el trigger sobre la base y la action a su SHA.
  const workflow = readFileSync(join(root, WORKFLOW_REL), "utf8");
  assert.equal(fileState(workflow), "igual");
  assert.match(workflow, /pull_request:/);
  assert.match(workflow, /push:/);
  assert.match(workflow, /branches: \["staging"\]/);
  assert.match(workflow, /secrets\.SONAR_TOKEN/);
  assert.doesNotMatch(workflow, /SONAR_HOST_URL/, "en Cloud nada apunta al Server");
  assert.doesNotMatch(workflow, /sonarcloud\.io/, "la URL la pone la action, no el workflow");
  // El secreto va por la entrada estándar; nada del token en argumentos, salida o ficheros.
  const set = g.calls.find((c) => c.args[1] === "set");
  assert.deepEqual(set.args.slice(0, 3), ["secret", "set", SONAR_TOKEN_VAR]);
  assert.equal(set.input, TOKEN);
  assert.ok(!set.args.join(" ").includes(TOKEN));
  for (const secreto of [TOKEN, FORGE]) {
    assert.ok(!out.includes(secreto), `valor en la salida: ${secreto}`);
    assert.ok(!properties.includes(secreto) && !workflow.includes(secreto), secreto);
    assert.ok(g.calls.every((c) => !c.args.join(" ").includes(secreto)), `valor en argumentos: ${secreto}`);
  }
  assert.ok(g.calls.every((c) => c.env.GH_TOKEN === FORGE));
});

test("apply con --host-url entra en modo Server: SONAR_HOST_URL en el workflow y sin organización (Escenario 3)", async () => {
  const root = project({ env: defaultEnv });
  const g = fakeGh();
  const out = await apply(root, g, ["--host-url", "https://sq.example.io", "--via", "docker"]);
  const r = JSON.parse(out);
  assert.equal(r.mode, "server");
  assert.equal(r.hostUrl, "https://sq.example.io");
  assert.equal(r.organization, null);
  const workflow = readFileSync(join(root, WORKFLOW_REL), "utf8");
  assert.match(workflow, /SONAR_HOST_URL: https:\/\/sq\.example\.io/);
  assert.doesNotMatch(workflow, /sonarcloud/);
  const properties = readFileSync(join(root, PROPERTIES_REL), "utf8");
  assert.doesNotMatch(properties, /sonar\.organization/, "la organización es solo de SonarCloud");
  assert.match(properties, /SONAR_HOST_URL=https:\/\/sq\.example\.io/, "la cabecera nombra la URL del Server");
  // --organization en modo Server se ignora y se avisa.
  const r2 = JSON.parse(await apply(root, g, ["--host-url", "https://sq.example.io"]));
  assert.ok(r2.warnings.some((w) => w.includes("se ignora en modo Server")));
});

test("apply repetido es idempotente y converge (CB-09)", async () => {
  const root = project({ env: defaultEnv });
  const g = fakeGh();
  await apply(root, g);
  const contenido = Object.fromEntries([PROPERTIES_REL, WORKFLOW_REL].map((rel) => [rel, readFileSync(join(root, rel), "utf8")]));
  const antes = walk(root);
  g.calls.length = 0;
  const r = JSON.parse(await apply(root, g));
  assert.deepEqual(byPath(r.files), { [PROPERTIES_REL]: "igual", [WORKFLOW_REL]: "igual" });
  // GitHub nunca devuelve el valor del secreto: se vuelve a fijar y queda actualizado.
  assert.deepEqual(r.secret, { name: SONAR_TOKEN_VAR, result: "actualizado" });
  const set = g.calls.find((c) => c.args[1] === "set");
  assert.equal(set.input, TOKEN);
  assert.deepEqual(walk(root), antes);
  for (const [rel, text] of Object.entries(contenido)) assert.equal(readFileSync(join(root, rel), "utf8"), text, rel);
  // El secreto ya existe y el .env no trae el token: se conserva.
  const sinToken = project({ env: `FORGE_TOKEN=${FORGE}\n` });
  const g2 = fakeGh({ secrets: [SONAR_TOKEN_VAR] });
  const r2 = JSON.parse(await apply(sinToken, g2));
  assert.deepEqual(r2.secret, { name: SONAR_TOKEN_VAR, result: "conservado" });
  assert.ok(!g2.calls.some((c) => c.args[1] === "set"));
});

test("apply actualiza sus ficheros cuando cambian los valores", async () => {
  const root = project({ env: defaultEnv });
  const g = fakeGh();
  await apply(root, g);
  const r = JSON.parse(await apply(root, g, ["--project-key", "otra_clave", "--base", "main"]));
  assert.deepEqual(byPath(r.files), { [PROPERTIES_REL]: "actualizado", [WORKFLOW_REL]: "actualizado" });
  assert.match(readFileSync(join(root, PROPERTIES_REL), "utf8"), /sonar\.projectKey=otra_clave\n/);
  assert.match(readFileSync(join(root, WORKFLOW_REL), "utf8"), /branches: \["main"\]/);
  assert.equal(r.baseBranch, "main");
});

test("apply rechaza lo que falta o no vale antes de escribir nada (CB-02, CB-08)", async () => {
  const casos = [
    [[], /Falta --project-key/],
    [["--project-key", "acme_app"], /Falta --organization/],
    [["--project-key", "cla ve"], /no vale para sonar\.projectKey/],
    [["--project-key", "acme_app", "--organization", "áboo"], /no vale para sonar\.organization/],
  ];
  for (const [extra, re] of casos) {
    const root = project({ env: defaultEnv });
    const g = fakeGh();
    await assert.rejects(run(["apply", "--root", root, ...extra], { exec: g.exec, probe: probeTodo }), (e) => e.code === 2 && re.test(e.message), JSON.stringify(extra));
    assert.equal(g.calls.length, 0, `llamó a gh con ${JSON.stringify(extra)}`);
    assert.deepEqual(walk(root), [".env"], `escribió con ${JSON.stringify(extra)}`);
  }
  // La rama se valida tras leer el repo: sin escribir ni fijar nada.
  const rootBase = project({ env: defaultEnv });
  const gBase = fakeGh();
  await assert.rejects(run(["apply", "--root", rootBase, ...applyArgs, "--base", "a..b"], { exec: gBase.exec, probe: probeTodo }), (e) => e.code === 2 && /no es válida/.test(e.message));
  assert.ok(!gBase.calls.some((c) => c.args[1] === "set"));
  assert.deepEqual(walk(rootBase), [".env"]);
  // Falta SONAR_TOKEN en el .env y no existe como secreto: error sin escribir ni fijar (CB-02).
  const root = project({ env: `FORGE_TOKEN=${FORGE}\n` });
  const g = fakeGh();
  await assert.rejects(apply(root, g), (e) => e.code === 2 && /Falta SONAR_TOKEN/.test(e.message) && /No se ha escrito nada/.test(e.message));
  assert.ok(!g.calls.some((c) => c.args[1] === "set"));
  assert.deepEqual(walk(root), [".env"]);
});

test("apply sin FORGE_TOKEN para antes de escribir y remite a los pasos manuales", async () => {
  for (const env of [undefined, "OTRA=1\n"]) {
    const root = project({ env });
    const g = fakeGh();
    await assert.rejects(apply(root, g), (e) => e.code === 4 && /FORGE_TOKEN|\.env/.test(e.message) && /No se ha escrito nada/.test(e.message));
    assert.equal(g.calls.length, 0);
    assert.deepEqual(walk(root), env === undefined ? [] : [".env"]);
  }
});

test("apply con 403 no escribe ni fija nada y remite a los pasos manuales (CB-03)", async () => {
  for (const msg of ["HTTP 403: Must have admin rights to Repository.", "HTTP 403: Resource not accessible by personal access token"]) {
    const donde = [
      (a) => a[0] === "repo",
      (a) => a[0] === "api" && /\/branches\//.test(a[1]),
      (a) => a[0] === "secret" && a[1] === "list",
    ];
    for (const pred of donde) {
      const root = project({ env: defaultEnv });
      const g = fakeGh({ failOn: (a) => (pred(a) ? msg : null) });
      await assert.rejects(apply(root, g), (e) => {
        assert.equal(e.code, 4, msg);
        assert.match(e.message, /permiso de administración/);
        assert.match(e.message, /No se ha escrito nada/);
        assert.match(e.message, /Settings → Secrets and variables → Actions/);
        return true;
      });
      assert.deepEqual(walk(root), [".env"], msg);
      assert.ok(!g.st.secrets.has(SONAR_TOKEN_VAR), "no fijó el secreto");
    }
  }
});

test("apply con gh que falla a mitad lista lo hecho y lo pendiente; repetirlo termina (RF-03)", async () => {
  const root = project({ env: defaultEnv });
  const g = fakeGh({ failOn: (a) => (a[1] === "set" ? "HTTP 500: boom" : null) });
  await assert.rejects(apply(root, g), (e) => {
    assert.match(e.message, /boom/);
    assert.match(e.message, /Quedó hecho: ficheros/);
    assert.match(e.message, /No se hizo: SONAR_TOKEN/);
    assert.match(e.message, /Repite apply para terminar/);
    return true;
  });
  // Los ficheros quedaron; el secreto no. Repetir apply termina el trabajo.
  assert.ok(exists(join(root, PROPERTIES_REL)) && exists(join(root, WORKFLOW_REL)));
  const g2 = fakeGh({ secrets: [] });
  const r = JSON.parse(await apply(root, g2));
  assert.deepEqual(byPath(r.files), { [PROPERTIES_REL]: "igual", [WORKFLOW_REL]: "igual" });
  assert.deepEqual(r.secret, { name: SONAR_TOKEN_VAR, result: "creado" });
  // Un 403 a mitad también lista lo hecho.
  const g3 = fakeGh({ failOn: (a) => (a[1] === "set" ? "HTTP 403: Forbidden" : null) });
  await assert.rejects(apply(project({ env: defaultEnv }), g3), (e) => e.code === 4 && /Quedó hecho: ficheros/.test(e.message) && /No se hizo: SONAR_TOKEN/.test(e.message));
});

test("apply conserva un fichero previo sin marca o con el hash roto y lo avisa (CB-05)", async () => {
  for (const previo of ["# mío, sin marca\nsonar.projectKey= vieja\n", render("sonar.projectKey=roto\n", {}, PROPERTIES_REL).replace("roto", "editado")]) {
    const root = project({ env: defaultEnv });
    writeFileSync(join(root, PROPERTIES_REL), previo);
    const g = fakeGh();
    const r = JSON.parse(await apply(root, g));
    assert.deepEqual(byPath(r.files), { [PROPERTIES_REL]: "conservado", [WORKFLOW_REL]: "creado" });
    assert.equal(readFileSync(join(root, PROPERTIES_REL), "utf8"), previo);
    assert.ok(r.warnings.some((w) => w.includes(PROPERTIES_REL) && /editado|sin la marca/.test(w)));
  }
});

test("apply con --skip-snapshot y sin vías listas deja la verificación pendiente (Escenario 5, CB-06)", async () => {
  const root = project({ env: defaultEnv });
  const g = fakeGh();
  const r = JSON.parse(await apply(root, g, ["--skip-snapshot"], { probe: fakeProbe({ docker: "missing", nodeOk: false, java: null, cli: false }) }));
  assert.equal(r.snapshot.estado, "omitido");
  assert.match(r.snapshot.motivo, /--skip-snapshot/);
  assert.match(r.snapshot.motivo, /CI se valida en la primera pull request/);
  assert.ok(r.files.every((f) => f.result === "creado"), "el setup queda completo igualmente");
  // Ninguna vía lista y nadie salta: también termina sin fallo, avisando lo pendiente.
  const r2 = JSON.parse(await apply(root, g, [], { probe: fakeProbe({ docker: false, java: null, cli: false }) }));
  assert.equal(r2.snapshot.estado, "pendiente");
  assert.match(r2.snapshot.motivo, /Ninguna vía local está lista/);
  assert.match(r2.snapshot.motivo, /CI se valida en la primera pull request/);
  // Vía elegida que no está lista: el setup no falla por eso.
  const r3 = JSON.parse(await apply(root, g, ["--via", "docker"], { probe: fakeProbe({ docker: false, java: null, cli: false }) }));
  assert.ok(r3.files.every((f) => f.result !== "conservado"));
});

test("apply con --via fija la cabecera a esa vía", async () => {
  const root = project({ env: defaultEnv });
  await apply(root, fakeGh(), ["--via", "npx"]);
  const properties = readFileSync(join(root, PROPERTIES_REL), "utf8");
  assert.match(properties, /vía npx/);
  assert.match(properties, /# npx: npx --yes @sonar\/scan/);
  assert.doesNotMatch(properties, /# Docker: docker run/, "una sola vía en la cabecera");
  // Sin --via, la cabecera trae los tres comandos.
  const root2 = project({ env: defaultEnv });
  await apply(root2, fakeGh());
  const tres = readFileSync(join(root2, PROPERTIES_REL), "utf8");
  for (const via of ["Docker", "npx", "CLI"]) assert.match(tres, new RegExp(`# ${via}: `));
});

test("apply con una rama base dada que no existe falla sin escribir; la predeterminada si no hay staging", async () => {
  const root = project({ env: defaultEnv });
  const g = fakeGh({ branches: ["main", "staging"] });
  await assert.rejects(apply(root, g, ["--base", "nueva"]), (e) => e.code === 3 && /nueva no existe/.test(e.message));
  assert.deepEqual(walk(root), [".env"]);
  const sinStaging = fakeGh({ branches: ["main"] });
  const r = JSON.parse(await apply(project({ env: defaultEnv }), sinStaging));
  assert.equal(r.baseBranch, "main", "sin staging, la rama predeterminada");
});

test("apply con remoto que no es de GitHub falla con código 3 sin escribir (CB-04)", async () => {
  for (const remote of ["https://gitlab.com/acme/app.git", null]) {
    const root = project({ remote, env: defaultEnv });
    const g = fakeGh();
    await assert.rejects(apply(root, g), (e) => e.code === 3 && /no es de GitHub|No hay remoto/.test(e.message));
    assert.equal(g.calls.length, 0);
    assert.deepEqual(walk(root), [".env"]);
  }
});

// --- reset ---

test("reset quita los íntegros, conserva los editados y lista el secreto pendiente (Escenario 8)", async () => {
  const root = project({ env: defaultEnv });
  const g = fakeGh();
  await apply(root, g);
  const editado = join(root, WORKFLOW_REL);
  writeFileSync(editado, "# mío, sin marca\n");
  g.calls.length = 0;
  const r = JSON.parse(await run(["reset", "--root", root], { exec: g.exec }));
  assert.equal(r.repository, "acme/app");
  assert.deepEqual(byPath(r.files), { [PROPERTIES_REL]: "quitado", [WORKFLOW_REL]: "conservado" });
  assert.ok(!exists(join(root, PROPERTIES_REL)));
  assert.equal(readFileSync(editado, "utf8"), "# mío, sin marca\n");
  assert.ok(r.warnings.some((w) => w.includes(WORKFLOW_NAME) && /editado|sin la marca/.test(w)));
  // El secreto sigue en el repo: queda listado como pendiente.
  assert.deepEqual(r.secret, { name: SONAR_TOKEN_VAR, enRepo: true, pendiente: true });
  assert.ok(g.calls.every((c) => c.args[1] !== "set"), "reset no fija nada");
  // Sin ficheros, todo ausente; sin el secreto en el repo, no queda pendiente.
  const g2 = fakeGh({ secrets: [] });
  const r2 = JSON.parse(await run(["reset", "--root", project({ env: defaultEnv })], { exec: g2.exec }));
  assert.ok(r2.files.every((f) => f.result === "ausente"));
  assert.deepEqual(r2.secret, { name: SONAR_TOKEN_VAR, enRepo: false, pendiente: false });
  // Un fichero sin marca tampoco lo quita reset (CB-05).
  const root3 = project({ env: defaultEnv });
  writeFileSync(join(root3, PROPERTIES_REL), "sonar.projectKey=previo\n");
  const r3 = JSON.parse(await run(["reset", "--root", root3], { exec: fakeGh().exec }));
  assert.equal(byPath(r3.files)[PROPERTIES_REL], "conservado");
  assert.equal(readFileSync(join(root3, PROPERTIES_REL), "utf8"), "sonar.projectKey=previo\n");
});

test("reset sin FORGE_TOKEN quita igualmente los ficheros y avisa de lo que no pudo comprobar", async () => {
  const root = project({ env: defaultEnv });
  await apply(root, fakeGh());
  writeFileSync(join(root, ".env"), "OTRA=1\n");
  const g = fakeGh();
  const r = JSON.parse(await run(["reset", "--root", root], { exec: g.exec }));
  assert.ok(r.files.every((f) => f.result === "quitado"));
  assert.equal(g.calls.length, 0);
  assert.ok(r.warnings.some((w) => /Sin FORGE_TOKEN/.test(w)));
  assert.equal(r.secret.pendiente, true, "sin poder consultarlo, el secreto queda pendiente");
});

// --- analyze ---

// Un proyecto con remoto de GitHub y el properties ya escrito, para analyze (y su detect).
async function analyzed({ env = defaultEnv, hostUrl = null } = {}) {
  const root = project({ env });
  writeFileSync(join(root, PROPERTIES_REL), `sonar.projectKey=acme_app\n${hostUrl ? "" : "sonar.organization=acme\n"}`);
  return root;
}

test("analyze valida token y projectKey contra la API antes de correr el scanner (Escenario 6)", async () => {
  const root = await analyzed();
  const seq = [];
  const f = fakeFetch();
  const fetchFn = async (url, opts) => {
    seq.push("fetch");
    return f.fn(url, opts);
  };
  const scan = fakeScan();
  const out = await run(["analyze", "--via", "cli", "--root", root], { probe: probeTodo, local: (c, a, o) => (seq.push("scan"), scan.exec(c, a, o)), fetchFn });
  const r = JSON.parse(out);
  assert.equal(r.ok, true);
  assert.equal(r.via, "cli");
  assert.equal(r.hostUrl, CLOUD_URL);
  assert.equal(r.projectKey, "acme_app");
  assert.equal(r.organization, "acme");
  // Dos llamadas a la API y el scanner solo después: nada se sube sin validar.
  assert.equal(f.urls.length, 2);
  assert.match(f.urls[0].url, /\/api\/authentication\/validate$/);
  assert.match(f.urls[1].url, /\/api\/components\/show\?component=acme_app$/);
  assert.ok(f.urls.every((u) => u.auth === `Bearer ${TOKEN}`), "el token va solo en la cabecera");
  assert.deepEqual(seq, ["fetch", "fetch", "scan"]);
  // El scanner corre con el token en el entorno del hijo y en la raíz del proyecto.
  assert.equal(scan.runs.length, 1);
  assert.equal(scan.runs[0].cmd, "sonar-scanner");
  assert.deepEqual(scan.runs[0].args, []);
  assert.equal(scan.runs[0].env.SONAR_TOKEN, TOKEN);
  assert.equal(scan.runs[0].env.SONAR_HOST_URL, CLOUD_URL);
  assert.equal(scan.runs[0].cwd, root);
  // Las vías docker y npx lanzan su comando propio.
  const docker = fakeScan();
  await run(["analyze", "--via", "docker", "--root", root], { probe: probeTodo, local: docker.exec, fetchFn });
  assert.match(docker.runs[0].args.join(" "), new RegExp(`run --rm -v .*:/usr/src -e SONAR_TOKEN -e SONAR_HOST_URL ${DOCKER_IMAGE}`.replace(/\//g, "\\/")));
  assert.equal(docker.runs[0].env.SONAR_HOST_URL, CLOUD_URL);
  const npx = fakeScan();
  await run(["analyze", "--via", "npx", "--root", root], { probe: probeTodo, local: npx.exec, fetchFn });
  assert.deepEqual(npx.runs[0].args, ["--yes", "@sonar/scan"]);
});

test("analyze corre la vía elegida aunque detect la marcara no lista, y exige que esté lista al correrla (Escenario 4)", async () => {
  const root = await analyzed();
  const f = fakeFetch();
  // detect la vio no lista; la persona la preparó y analyze vuelve a comprobarla.
  const antesNo = fakeProbe({ docker: false, java: "17.0.2", cli: false });
  const d = JSON.parse(await run(["detect", "--root", root], { exec: fakeGh().exec, probe: antesNo }));
  assert.equal(d.vias.find((v) => v.via === "cli").lista, false);
  const scan = fakeScan();
  const r = JSON.parse(await run(["analyze", "--via", "cli", "--root", root], { probe: probeTodo, local: scan.exec, fetchFn: f.fn }));
  assert.equal(r.ok, true);
  assert.equal(scan.runs.length, 1);
  // Sin prepararla, analyze no llama al scanner: sale con 6 y el motivo.
  const scan2 = fakeScan();
  await assert.rejects(
    run(["analyze", "--via", "cli", "--root", root], { probe: antesNo, local: scan2.exec, fetchFn: f.fn }),
    (e) => e.code === 6 && /La vía cli no está lista/.test(e.message) && /No se ha llamado al scanner/.test(e.message),
  );
  assert.equal(scan2.runs.length, 0);
});

test("analyze en modo Server usa la URL dada y no exige organización", async () => {
  const root = await analyzed({ hostUrl: "server" });
  const f = fakeFetch();
  const scan = fakeScan();
  const r = JSON.parse(await run(["analyze", "--via", "cli", "--root", root, "--host-url", "https://sq.example.io"], { probe: probeTodo, local: scan.exec, fetchFn: f.fn }));
  assert.equal(r.hostUrl, "https://sq.example.io");
  assert.equal(r.organization, null);
  assert.ok(f.urls.every((u) => u.url.startsWith("https://sq.example.io/api/")));
  assert.equal(scan.runs[0].env.SONAR_HOST_URL, "https://sq.example.io");
  // La URL también puede venir del .env.
  const delEnv = await analyzed({ env: `SONAR_TOKEN=${TOKEN}\nSONAR_HOST_URL=https://sq.interno.io\n`, hostUrl: "server" });
  const r2 = JSON.parse(await run(["analyze", "--via", "cli", "--root", delEnv], { probe: probeTodo, local: scan.exec, fetchFn: fakeFetch().fn }));
  assert.equal(r2.hostUrl, "https://sq.interno.io");
});

test("analyze falla antes de subir con token rechazado, projectKey inexistente o red caída (Escenario 6, CB-07)", async () => {
  const root = await analyzed();
  const scan = fakeScan();
  await assert.rejects(
    run(["analyze", "--via", "cli", "--root", root], { probe: probeTodo, local: scan.exec, fetchFn: fakeFetch({ valid: false }).fn }),
    (e) => e.code === 6 && /rechazó el token/.test(e.message) && /Nada se ha subido/.test(e.message),
  );
  await assert.rejects(
    run(["analyze", "--via", "cli", "--root", root], { probe: probeTodo, local: scan.exec, fetchFn: fakeFetch({ projectStatus: 404 }).fn }),
    (e) => e.code === 6 && /no existe en https:\/\/sonarcloud\.io/.test(e.message) && /Nada se ha subido/.test(e.message),
  );
  await assert.rejects(
    run(["analyze", "--via", "cli", "--root", root], { probe: probeTodo, local: scan.exec, fetchFn: fakeFetch({ fail: true }).fn }),
    (e) => e.code === 6 && /No se pudo contactar/.test(e.message),
  );
  assert.equal(scan.runs.length, 0, "el scanner no corrió");
  assert.equal(fakeFetch().urls.length, 0);
});

test("analyze rechaza argumentos y ficheros incompletos con código 2, sin llamar a la API", async () => {
  const root = await analyzed();
  const f = fakeFetch();
  const scan = fakeScan();
  const opts = { probe: probeTodo, local: scan.exec, fetchFn: f.fn };
  await assert.rejects(run(["analyze", "--root", root], opts), (e) => e.code === 2 && /Falta --via/.test(e.message));
  const sinToken = await analyzed({ env: "OTRA=1\n" });
  await assert.rejects(run(["analyze", "--via", "cli", "--root", sinToken], opts), (e) => e.code === 2 && /Falta SONAR_TOKEN/.test(e.message));
  // properties ausente
  const sin = mkdtempSync(join(tmpdir(), "ssq-no-"));
  writeFileSync(join(sin, ".env"), `SONAR_TOKEN=${TOKEN}\n`);
  await assert.rejects(run(["analyze", "--via", "cli", "--root", sin], opts), (e) => e.code === 2 && /Falta sonar-project\.properties/.test(e.message));
  // properties sin projectKey
  writeFileSync(join(sin, PROPERTIES_REL), "sonar.sources=.\n");
  await assert.rejects(run(["analyze", "--via", "cli", "--root", sin], opts), (e) => e.code === 2 && /no declara sonar\.projectKey/.test(e.message));
  // Cloud sin organización
  writeFileSync(join(sin, PROPERTIES_REL), "sonar.projectKey=acme_app\n");
  await assert.rejects(run(["analyze", "--via", "cli", "--root", sin], opts), (e) => e.code === 2 && /no declara sonar\.organization/.test(e.message));
  assert.equal(f.urls.length, 0, "nada llegó a la API");
  assert.equal(scan.runs.length, 0, "el scanner no corrió");
});

test("analyze con el scanner que falla sale con 6, el motivo y lo escrito en pie (CB-07)", async () => {
  const root = await analyzed();
  const properties = readFileSync(join(root, PROPERTIES_REL), "utf8");
  const scan = fakeScan({ fail: { message: "exit 2", stderr: `ERROR: Network error: getaddrinfo ENOTFOUND sonarcloud.io ${TOKEN}` } });
  await assert.rejects(
    run(["analyze", "--via", "cli", "--root", root], { probe: probeTodo, local: scan.exec, fetchFn: fakeFetch().fn }),
    (e) => {
      assert.equal(e.code, 6);
      assert.match(e.message, /El scanner no llegó al servidor/);
      assert.match(e.message, /lo escrito por apply queda en pie/i);
      // El mensaje nunca lleva el valor del token.
      assert.ok(!e.message.includes(TOKEN));
      return true;
    },
  );
  assert.equal(readFileSync(join(root, PROPERTIES_REL), "utf8"), properties, "lo escrito queda en pie");
  // projectKey inexistente según el scanner: el motivo apunta a la clave.
  const scan404 = fakeScan({ fail: { message: "exit 1", stderr: "ERROR: Project 'otra' not found (404)" } });
  await assert.rejects(run(["analyze", "--via", "cli", "--root", root], { probe: probeTodo, local: scan404.exec, fetchFn: fakeFetch().fn }), (e) => e.code === 6 && /El projectKey no existe/.test(e.message));
});

// --- Binarios falsos en PATH, el patrón de scripts.test.sh ---

test("con binarios falsos en PATH, detect, apply y analyze corren de punta a punta", async () => {
  const bin = mkdtempSync(join(tmpdir(), "ssq-bin-"));
  const script = (name, body) => {
    const path = join(bin, name);
    writeFileSync(path, `#!/usr/bin/env bash\n${body}\n`);
    chmodSync(path, 0o755);
  };
  script("docker", '[[ "$1" == "info" ]] && echo "Server Version: 27" && exit 0; exit 1');
  script("java", 'echo "openjdk version \\"17.0.2\\" 2025-01-21" >&2');
  script("sonar-scanner", 'if [[ "$1" == "-v" ]]; then echo "SonarQube Scanner 7.0"; exit 0; fi; echo "scanner OK" >stamp.txt; exit 0');
  const root = project({ env: defaultEnv });
  const g = fakeGh();
  const oldPath = process.env.PATH;
  process.env.PATH = `${bin}:${oldPath}`;
  try {
    // defaultProbe corre los binarios de verdad: los falsos responden.
    const d = JSON.parse(await run(["detect", "--root", root], { exec: g.exec }));
    const vias = Object.fromEntries(d.vias.map((v) => [v.via, v.lista]));
    assert.deepEqual(vias, { docker: true, npx: true, cli: true }, "node real y java 17 falsa bastan para npx");
    const r = JSON.parse(await run(["apply", "--root", root, ...applyArgs, "--via", "cli"], { exec: g.exec }));
    assert.ok(r.files.every((f) => f.result === "creado"));
    assert.equal(r.snapshot.estado, "pendiente");
    assert.match(readFileSync(join(root, PROPERTIES_REL), "utf8"), /# CLI: sonar-scanner/);
    // localExec corre la CLI falsa, que deja su sello en la raíz.
    const out = await run(["analyze", "--via", "cli", "--root", root], { fetchFn: fakeFetch().fn });
    assert.equal(JSON.parse(out).ok, true);
    assert.equal(readFileSync(join(root, "stamp.txt"), "utf8").trim(), "scanner OK");
  } finally {
    process.env.PATH = oldPath;
  }
});

test("la plantilla properties y el workflow renderizados quedan con la marca intacta", async () => {
  const root = project({ env: defaultEnv });
  await apply(root, fakeGh());
  for (const rel of [PROPERTIES_REL, WORKFLOW_REL]) {
    const text = readFileSync(join(root, rel), "utf8");
    assert.doesNotMatch(text, /\{\{[A-Z_]+\}\}/, rel);
    assert.equal(fileState(text), "igual", rel);
  }
  // La acción de checkout y la de análisis de las plantillas existen en assets.
  const workflow = read(`assets/workflows/${WORKFLOW_NAME}`);
  assert.match(workflow, /actions\/checkout@[0-9a-f]{40}/);
  assert.match(workflow, /SonarSource\/sonarqube-scan-action@[0-9a-f]{40}/);
  assert.match(workflow, /secrets\.SONAR_TOKEN/);
  assert.match(workflow, /GITHUB_TOKEN/);
  assert.match(workflow, /fetch-depth: 0/);
});
