#!/usr/bin/env node
import { execFile as execFileCb } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { promisify } from "node:util";

const execFile = promisify(execFileCb);

const here = dirname(fileURLToPath(import.meta.url));
export const ASSETS_DIR = join(here, "..", "assets");

export class SetupSonarQubeError extends Error {
  constructor(message, code = 1) {
    super(message);
    this.code = code;
  }
}

export const SONAR_TOKEN_VAR = "SONAR_TOKEN";
export const HOST_URL_VAR = "SONAR_HOST_URL";
export const PROPERTIES_REL = "sonar-project.properties";
export const WORKFLOW_NAME = "sonarqube.yml";
export const WORKFLOW_REL = join(".github", "workflows", WORKFLOW_NAME);
export const CLOUD_URL = "https://sonarcloud.io";
export const DOCKER_IMAGE = "sonarsource/sonar-scanner-cli:11";
export const VIAS = ["docker", "npx", "cli"];
export const VIA_LABEL = { docker: "Docker", npx: "npx", cli: "CLI" };
export const MARK = "setup-sonarqube";

const MARKER_RE = /^(?:#|\/\/) setup-sonarqube sha256=([0-9a-f]{64})$/;

// --- Marca de hash ---

const sha256 = (text) => createHash("sha256").update(text, "utf8").digest("hex");

// La marca es un comentario de la primera línea: «#» en YAML y properties, «//» en .mjs.
const commentPrefix = (name) => (name.endsWith(".mjs") ? "//" : "#");

export function marker(body, name = "x.yml") {
  return `${commentPrefix(name)} ${MARK} sha256=${sha256(body)}`;
}

// Separa la marca (primera línea) del resto. {hash, rest} o null si no hay marca.
function splitMarker(text) {
  const nl = text.indexOf("\n");
  if (nl === -1) return null;
  const m = MARKER_RE.exec(text.slice(0, nl).replace(/\r$/, ""));
  return m ? { hash: m[1], rest: text.slice(nl + 1) } : null;
}

// Rellena los marcadores {{...}} y antepone la marca con el hash del resto.
// Un marcador con valor vacío («») y solo en su línea desaparece con la línea entera:
// así la línea de sonar.organization (Cloud) y la de SONAR_HOST_URL (Server) salen o se van según el modo.
export function render(template, values, name = "x.yml") {
  let body = template;
  for (const [key, value] of Object.entries(values)) {
    if (value === null || value === undefined) continue;
    const text = String(value);
    if (text === "") body = body.replace(new RegExp(`^[ \\t]*\\{\\{${key}\\}\\}\\n`, "m"), "");
    else body = body.replace(new RegExp(`\\{\\{${key}\\}\\}`, "g"), text);
  }
  return `${marker(body, name)}\n${body}`;
}

// ausente, igual (marca válida y hash que coincide: la skill lo escribió y nadie lo tocó) o editado (sin marca o con hash roto).
export function fileState(text) {
  if (text === null) return "ausente";
  const parts = splitMarker(text);
  return parts && sha256(parts.rest) === parts.hash ? "igual" : "editado";
}

// --- Argumentos ---

export const USAGE = [
  "Uso: setup-sonarqube.mjs <detect|apply|reset|analyze> [opciones]",
  "  detect   Repositorio, rama predeterminada, acceso de gh, ficheros y su estado, SONAR_TOKEN y las tres vías de análisis local (JSON). No escribe.",
  "  apply    Escribe sonar-project.properties y el workflow, y fija SONAR_TOKEN del .env como secreto del repo. Pide --project-key y, en Cloud, --organization.",
  "  reset    Quita los ficheros que escribió apply con la marca intacta; los editados se conservan. Lista SONAR_TOKEN como secreto pendiente. No hace commit.",
  "  analyze  Corre la instantánea local con --via docker|npx|cli: valida token, sonar.projectKey y properties antes de subir. Sale con 6 si falla.",
  "Opciones: --base RAMA  --project-key CLAVE  --organization ORG  --host-url URL  --via docker|npx|cli  --skip-snapshot  --root RUTA",
].join("\n");

export function parseArgs(argv) {
  const [command, ...rest] = argv;
  const opts = { command, root: null, base: null, projectKey: null, organization: null, hostUrl: null, via: null, skipSnapshot: false };
  let i = 0;
  const take = (flag) => {
    const value = rest[++i];
    if (value === undefined || value === "" || value.startsWith("--")) throw new SetupSonarQubeError(`${flag} necesita un valor.`, 2);
    return value;
  };
  for (; i < rest.length; i++) {
    const a = rest[i];
    if (a === "--root") opts.root = take("--root");
    else if (a === "--base") opts.base = take("--base");
    else if (a === "--project-key") opts.projectKey = take("--project-key");
    else if (a === "--organization") opts.organization = take("--organization");
    else if (a === "--host-url") opts.hostUrl = take("--host-url");
    else if (a === "--via") {
      const value = take("--via");
      if (!VIAS.includes(value)) throw new SetupSonarQubeError(`--via debe ser una de: ${VIAS.join(", ")}.`, 2);
      opts.via = value;
    } else if (a === "--skip-snapshot") opts.skipSnapshot = true;
    else throw new SetupSonarQubeError(`Argumento desconocido: ${a}\n${USAGE}`, 2);
  }
  return opts;
}

// --- .env ---

export function parseEnv(text) {
  const values = {};
  for (const raw of String(text).replace(/\r/g, "").split("\n")) {
    const m = /^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/.exec(raw);
    if (!m) continue;
    const value = m[2].trim();
    const quoted = /^(["'])(.*?)\1(?:\s+#.*)?$/.exec(value);
    const plain = quoted ? quoted[2] : value.replace(/\s+#.*$/, "").trim();
    if (plain !== "") values[m[1]] = plain;
  }
  return values;
}

// Lee solo los valores que usa el script y nunca los imprime.
// El token de gh es FORGE_TOKEN (GITHUB_TOKEN como respaldo, como gh.sh); el de Sonar, SONAR_TOKEN.
export function loadEnv(root) {
  const path = join(root, ".env");
  let text;
  try {
    text = readFileSync(path, "utf8");
  } catch (e) {
    if (e.code === "ENOENT") return { exists: false, forgeToken: null, sonarToken: null, hostUrl: null };
    throw e;
  }
  const values = parseEnv(text);
  return {
    exists: true,
    forgeToken: values.FORGE_TOKEN ?? values.GITHUB_TOKEN ?? null,
    sonarToken: values.SONAR_TOKEN ?? null,
    hostUrl: values[HOST_URL_VAR] ?? null,
  };
}

// --- Validaciones ---

// La rama acaba en YAML entre comillas: solo caracteres seguros, sin comillas ni «\».
export function validateBranch(name, label = "La rama") {
  const ok =
    typeof name === "string" &&
    /^[A-Za-z0-9_][A-Za-z0-9_.\/-]*$/.test(name) &&
    !name.includes("..") &&
    !name.includes("//") &&
    !/[\/.]$/.test(name) &&
    !name.endsWith(".lock");
  if (!ok) throw new SetupSonarQubeError(`${label} «${name}» no es válida: usa letras, números, «_», «.», «-» y «/», sin «..» ni «//».`, 2);
  return name;
}

// SonarQube admite letras, números y «_ . : -», empezando por letra o número.
export function validateProjectKey(value) {
  if (typeof value !== "string" || !/^[A-Za-z0-9][A-Za-z0-9._:-]*$/.test(value)) {
    throw new SetupSonarQubeError(`«${value}» no vale para sonar.projectKey: usa letras, números y «_ . : -», empezando por letra o número.`, 2);
  }
  return value;
}

export function validateOrganization(value) {
  if (typeof value !== "string" || !/^[A-Za-z0-9][A-Za-z0-9_-]*$/.test(value)) {
    throw new SetupSonarQubeError(`«${value}» no vale para sonar.organization: usa letras, números, «_» y «-», empezando por letra o número.`, 2);
  }
  return value;
}

export function validateHostUrl(value, label = "La URL") {
  if (typeof value !== "string" || !/^https?:\/\/[^\s"'`]+$/.test(value)) {
    throw new SetupSonarQubeError(`${label} «${value}» no es válida: debe empezar por http:// o https://, sin espacios ni comillas.`, 2);
  }
  return value.replace(/\/+$/, "");
}

// --- gh ---

// exec(args, {input, env, cwd}) -> stdout. Lanza SetupSonarQubeError con `status` si gh falla.
export function defaultExec(args, { input, env, cwd } = {}) {
  return new Promise((resolvePromise, reject) => {
    const child = execFileCb("gh", args, { env: { ...process.env, ...env }, cwd, maxBuffer: 8 * 1024 * 1024 }, (error, stdout, stderr) => {
      if (!error) return resolvePromise(stdout);
      const err = new SetupSonarQubeError(error.code === "ENOENT" ? "gh no está instalado." : String(stderr || error.message).trim(), 4);
      err.missing = error.code === "ENOENT";
      err.stderr = String(stderr ?? "");
      reject(err);
    });
    if (input !== undefined) child.stdin.end(input);
    else child.stdin.end();
  });
}

// El token de gh va solo en el entorno del proceso hijo; el secreto, solo por la entrada estándar.
export function makeGh({ token, exec = defaultExec, root }) {
  const env = token ? { GH_TOKEN: token, GITHUB_TOKEN: token, GH_ENTERPRISE_TOKEN: token } : {};
  return (args, { input, cwd } = {}) => exec(args, { input, env, cwd: cwd ?? root });
}

const notFound = (e) => /404|not found/i.test(e?.stderr ?? e?.message ?? "");

// gh responde 403 cuando el token no tiene permiso de administración sobre el repositorio.
const FORBIDDEN_RE = /\b403\b|must have admin|forbidden|resource not accessible/i;
export const isForbidden = (e) => !e?.forbidden && FORBIDDEN_RE.test(`${e?.stderr ?? ""} ${e?.message ?? ""}`);

export function permissionError(repository) {
  const err = new SetupSonarQubeError(
    `El FORGE_TOKEN del .env no tiene permiso de administración sobre ${repository ?? "el repositorio"} (gh respondió 403). Hace falta para fijar secretos. No se ha escrito ni fijado nada. Da al token permiso de administración del repositorio y repite, o fija SONAR_TOKEN a mano en «Settings → Secrets and variables → Actions» del repositorio y copia a mano las plantillas de la skill.`,
    4,
  );
  err.forbidden = true;
  return err;
}

// Cambia el 403 de gh por el mensaje de permiso; el resto de errores pasa igual.
export function guardAdmin(gh, repository) {
  return async (args, options) => {
    try {
      return await gh(args, options);
    } catch (e) {
      throw isForbidden(e) ? permissionError(repository) : e;
    }
  };
}

export async function repoInfo(gh, root) {
  const out = JSON.parse(await gh(["repo", "view", "--json", "nameWithOwner,defaultBranchRef"], { cwd: root }));
  return { repository: out.nameWithOwner, defaultBranch: out.defaultBranchRef?.name ?? null };
}

// owner/repo del remoto origin, solo si es de github.com.
export async function remoteRepository(root) {
  let url;
  try {
    ({ stdout: url } = await execFile("git", ["remote", "get-url", "origin"], { cwd: root }));
  } catch {
    throw new SetupSonarQubeError("No hay remoto origin. El análisis en CI es un workflow de GitHub Actions.", 3);
  }
  const m = /^(?:https:\/\/(?:[^@/]+@)?github\.com\/|git@github\.com:|ssh:\/\/git@github\.com\/)([^/]+\/[^/]+?)(?:\.git)?\/?$/.exec(url.trim());
  if (!m) throw new SetupSonarQubeError("El remoto origin no es de GitHub. El análisis en CI es un workflow de GitHub Actions; otros forges quedan fuera.", 3);
  return m[1];
}

export async function branchExists(gh, repository, branch) {
  try {
    await gh(["api", `repos/${repository}/branches/${encodeURIComponent(branch)}`, "--silent"]);
    return true;
  } catch (e) {
    if (notFound(e)) return false;
    throw e;
  }
}

// Si el secreto existe. GitHub nunca devuelve su valor.
export async function secretExists(gh, repository, name) {
  try {
    const list = JSON.parse((await gh(["secret", "list", "--repo", repository, "--json", "name"])) || "[]");
    return list.some((secret) => secret.name === name);
  } catch (e) {
    if (notFound(e)) return false;
    throw e;
  }
}

// --- Ficheros ---

function readIfExists(path) {
  try {
    return readFileSync(path, "utf8");
  } catch (e) {
    if (e.code === "ENOENT") return null;
    throw e;
  }
}

// Ficheros que escribe apply: ruta relativa al proyecto y plantilla de origen.
export function managedFiles(assetsDir = ASSETS_DIR) {
  return [
    { rel: PROPERTIES_REL, source: join(assetsDir, "sonar-project.properties") },
    { rel: WORKFLOW_REL, source: join(assetsDir, "workflows", WORKFLOW_NAME) },
  ];
}

export function fileReport({ root, assetsDir = ASSETS_DIR }) {
  return managedFiles(assetsDir).map(({ rel }) => ({ path: rel, state: fileState(readIfExists(join(root, rel))) }));
}

// Cabecera del properties con el comando repetible de la instantánea, sin rutas del paquete ni del agente.
export function snapshotHeader(via, hostUrl) {
  const commands = {
    docker: `docker run --rm -v "$PWD:/usr/src" -e SONAR_TOKEN -e ${HOST_URL_VAR} ${DOCKER_IMAGE}`,
    npx: "npx --yes @sonar/scan",
    cli: "sonar-scanner",
  };
  const chosen = via ? [via] : VIAS;
  const title = via
    ? `# Instantánea local de SonarQube (vía ${VIA_LABEL[via]}): repite el análisis cuando quieras.`
    : "# Instantánea local de SonarQube: repite el análisis cuando quieras; un comando por vía.";
  const lines = [
    title,
    `# Antes de cada comando, en el entorno: SONAR_TOKEN y ${HOST_URL_VAR}=${hostUrl}. El token nunca va en este fichero ni en el chat.`,
  ];
  for (const v of chosen) lines.push(`# ${VIA_LABEL[v]}: ${commands[v]}`);
  return lines.join("\n");
}

// Valores de render de cada plantilla, por nombre de fichero.
export function renderValues({ projectKey, organization, hostUrl, baseBranch, via }) {
  return {
    [PROPERTIES_REL]: {
      SNAPSHOT_HEADER: snapshotHeader(via, hostUrl),
      PROJECT_KEY: projectKey,
      ORGANIZATION_LINE: organization ? `sonar.organization=${organization}` : "",
    },
    [WORKFLOW_NAME]: {
      BASE_BRANCH: baseBranch,
      HOST_URL_LINE: hostUrl === CLOUD_URL ? "" : `${HOST_URL_VAR}: ${hostUrl}`,
    },
  };
}

export function writeFiles({ root, values, assetsDir = ASSETS_DIR }) {
  return managedFiles(assetsDir).map(({ rel, source }) => {
    const name = rel.split(/[\\/]/).pop();
    const rendered = render(readFileSync(source, "utf8"), values[name] ?? {}, name);
    const target = join(root, rel);
    const existing = readIfExists(target);
    const state = fileState(existing);
    let result;
    if (state === "editado") result = "conservado";
    else if (state === "igual" && existing === rendered) result = "igual";
    else result = state === "ausente" ? "creado" : "actualizado";
    if (result === "creado" || result === "actualizado") {
      mkdirSync(dirname(target), { recursive: true });
      writeFileSync(target, rendered);
    }
    return { path: rel, result };
  });
}

// Quita los ficheros con marca válida y hash intacto; los editados o sin marca se conservan con aviso.
export function removeFiles({ root, assetsDir = ASSETS_DIR }) {
  return managedFiles(assetsDir).map(({ rel }) => {
    const target = join(root, rel);
    const state = fileState(readIfExists(target));
    if (state === "ausente") return { path: rel, result: "ausente" };
    if (state === "editado") return { path: rel, result: "conservado" };
    unlinkSync(target);
    return { path: rel, result: "quitado" };
  });
}

// --- Vías de análisis local ---

// probe(cmd, args) -> {ok, stdout, stderr, missing}; nunca lanza.
export async function defaultProbe(cmd, args, { cwd } = {}) {
  try {
    const { stdout, stderr } = await execFile(cmd, args, { cwd, maxBuffer: 2 * 1024 * 1024 });
    return { ok: true, stdout: String(stdout), stderr: String(stderr), missing: false };
  } catch (e) {
    return { ok: false, stdout: String(e.stdout ?? ""), stderr: String(e.stderr ?? ""), message: String(e.message ?? ""), missing: e.code === "ENOENT" };
  }
}

// Java 8 se declaraba «1.8.0_x»: con mayor 1, la versión es el siguiente número.
export function parseJavaVersion(text) {
  const m = /version "(\d+)(?:\.(\d+))?/.exec(String(text));
  if (!m) return null;
  if (m[1] === "1") return m[2] === undefined ? null : Number(m[2]);
  return Number(m[1]);
}

// Las tres vías, siempre las tres, listas o no, cada una con su motivo y qué implica.
export async function viasState(probe = defaultProbe) {
  const docker = await probe("docker", ["info"]);
  const node = await probe("node", ["--version"]);
  const java = await probe("java", ["-version"]);
  const cli = await probe("sonar-scanner", ["-v"]);
  const javaVersion = java.ok ? parseJavaVersion(`${java.stderr}${java.stdout}`) : null;
  let npxMotivo = null;
  if (!node.ok) npxMotivo = "Falta Node en PATH.";
  else if (javaVersion === null) npxMotivo = "Falta Java en PATH: el paquete @sonar/scan lo necesita (17 o más).";
  else if (javaVersion < 17) npxMotivo = `Hay Java ${javaVersion} y el scanner npm necesita Java 17 o más.`;
  return [
    {
      via: "docker",
      lista: docker.ok,
      motivo: docker.ok ? null : docker.missing ? "Docker no está instalado." : "El daemon de Docker no responde: arranca Docker Desktop o el servicio de Docker.",
      implica: `Corre el scanner en un contenedor efímero (${DOCKER_IMAGE}); no instala nada en tu máquina.`,
    },
    {
      via: "npx",
      lista: npxMotivo === null,
      motivo: npxMotivo,
      implica: "Descarga el paquete npm @sonar/scan en la caché de npx; necesita Node y Java 17 o más en la máquina.",
    },
    {
      via: "cli",
      lista: cli.ok,
      motivo: cli.ok ? null : "La CLI sonar-scanner no está en PATH.",
      implica: "Usa la CLI sonar-scanner ya instalada; no descarga nada en la instantánea.",
    },
  ];
}

// .env ignorado por git: si no lo está, la skill avisa antes de pedir el token.
export async function envInGitignore(root, exec = execFile) {
  try {
    await exec("git", ["check-ignore", "--quiet", ".env"], { cwd: root });
    return true;
  } catch {
    return false;
  }
}

// --- detect ---

export async function detectAll({ root, gh, remote, env, probe = defaultProbe }) {
  const report = {
    repository: remote,
    defaultBranch: null,
    gh: { available: false, reason: null },
    envFile: { exists: env.exists, sonarTokenInEnv: env.sonarToken !== null, envInGitignore: await envInGitignore(root) },
    files: fileReport({ root }),
    secret: { name: SONAR_TOKEN_VAR, enRepo: null },
    vias: [],
  };
  report.gh.reason = env.forgeToken ? null : env.exists ? "El .env no tiene FORGE_TOKEN ni GITHUB_TOKEN." : "Falta el .env con FORGE_TOKEN.";
  if (!report.gh.reason) {
    try {
      const info = await repoInfo(guardAdmin(gh, remote), root);
      report.repository = info.repository;
      report.defaultBranch = info.defaultBranch;
      report.secret.enRepo = await secretExists(guardAdmin(gh, info.repository), info.repository, SONAR_TOKEN_VAR);
      report.gh.available = true;
    } catch (e) {
      report.gh.reason = e.missing ? "gh no está instalado." : e.forbidden ? e.message : `gh no responde con el token del proyecto: ${e.message}`;
    }
  }
  report.vias = await viasState(probe);
  return report;
}

// --- apply ---

// El valor va solo por la entrada estándar. GitHub nunca devuelve el valor guardado:
// un secreto existente se vuelve a fijar con el valor del .env («actualizado»), no se puede comparar.
export async function ensureSecret(gh, repository, token, exists) {
  await gh(["secret", "set", SONAR_TOKEN_VAR, "--repo", repository], { input: token });
  return exists ? "actualizado" : "creado";
}

// Si gh falla a mitad, el error dice qué quedó hecho y qué no. Repetir apply termina el trabajo.
function partialError(e, done, pending) {
  if (done.length === 0) return e;
  const err = new SetupSonarQubeError(
    `${e.message}\nQuedó hecho: ${done.join(", ")}.\nNo se hizo: ${pending.join(", ") || "nada más"}.\nRepite apply para terminar.`,
    e instanceof SetupSonarQubeError ? e.code : 5,
  );
  err.forbidden = e.forbidden;
  return err;
}

// Ejecuta los pasos en orden y anota los hechos.
async function runSteps(steps) {
  const done = [];
  const results = {};
  for (let i = 0; i < steps.length; i++) {
    const [label, fn] = steps[i];
    try {
      results[label] = await fn();
    } catch (e) {
      throw partialError(e, done, steps.slice(i).map(([l]) => l));
    }
    done.push(label);
  }
  return results;
}

export async function applyAll({ root, gh: rawGh, opts, env, remote, probe = defaultProbe, assetsDir = ASSETS_DIR }) {
  // Validaciones que no escriben nada (código 2).
  if (!opts.projectKey) throw new SetupSonarQubeError("Falta --project-key: la clave del proyecto en SonarQube. No se ha escrito nada.", 2);
  const projectKey = validateProjectKey(opts.projectKey);
  const hostUrl = opts.hostUrl ? validateHostUrl(opts.hostUrl, "La URL de --host-url") : CLOUD_URL;
  const mode = opts.hostUrl ? "server" : "cloud";
  let organization = null;
  if (mode === "cloud") {
    if (!opts.organization) throw new SetupSonarQubeError("Falta --organization: en SonarCloud el proyecto pertenece a una organización. No se ha escrito nada.", 2);
    organization = validateOrganization(opts.organization);
  }
  if (!env.forgeToken) {
    throw new SetupSonarQubeError(
      `${env.exists ? "El .env no tiene FORGE_TOKEN ni GITHUB_TOKEN." : "Falta el .env con FORGE_TOKEN."} No se ha escrito nada. Fija SONAR_TOKEN a mano en «Settings → Secrets and variables → Actions» del repositorio y copia a mano las plantillas de la skill.`,
      4,
    );
  }
  let info;
  try {
    info = await repoInfo(guardAdmin(rawGh, remote), root);
  } catch (e) {
    if (e.forbidden) throw new SetupSonarQubeError(`${e.message} No se ha escrito nada.`, 4);
    throw new SetupSonarQubeError(
      `${e.missing ? "gh no está instalado." : `gh no responde con el token del proyecto: ${e.message}`} No se ha escrito nada. Fija SONAR_TOKEN y copia las plantillas a mano si prefieres no arreglar el token.`,
      4,
    );
  }
  const { repository, defaultBranch } = info;
  if (!defaultBranch) throw new SetupSonarQubeError("El repositorio no tiene rama predeterminada en el remoto.", 3);
  const gh = guardAdmin(rawGh, repository);
  let baseBranch = opts.base;
  let secretInRepo;
  try {
    if (baseBranch) baseBranch = validateBranch(baseBranch, "La rama base");
    else baseBranch = (await branchExists(gh, repository, "staging")) ? "staging" : defaultBranch;
    if (!(await branchExists(gh, repository, baseBranch))) throw new SetupSonarQubeError(`La rama base ${baseBranch} no existe en el remoto.`, 3);
    secretInRepo = await secretExists(gh, repository, SONAR_TOKEN_VAR);
  } catch (e) {
    if (e.forbidden) throw new SetupSonarQubeError(`${e.message} No se ha escrito nada.`, 4);
    throw e;
  }
  const token = env.sonarToken;
  if (token === null && !secretInRepo) {
    throw new SetupSonarQubeError(`Falta ${SONAR_TOKEN_VAR} en el .env y no existe como secreto del repositorio. No se ha escrito nada.`, 2);
  }

  const results = await runSteps([
    [
      "ficheros",
      () => writeFiles({ root, assetsDir, values: renderValues({ projectKey, organization, hostUrl, baseBranch, via: opts.via }) }),
    ],
    [SONAR_TOKEN_VAR, () => (token === null ? "conservado" : ensureSecret(gh, repository, token, secretInRepo))],
  ]);

  const files = results.ficheros;
  const warnings = files.filter((f) => f.result === "conservado").map((f) => `${f.path} está editado o sin la marca de la skill: se conserva.`);
  if (mode === "server" && opts.organization) warnings.push("--organization se ignora en modo Server: sonar.organization es solo de SonarCloud.");
  const vias = await viasState(probe);
  const algunaLista = vias.some((v) => v.lista);
  const snapshot = {
    estado: opts.skipSnapshot ? "omitido" : "pendiente",
    motivo: opts.skipSnapshot
      ? "Elegido --skip-snapshot: la verificación local queda pendiente y el CI se valida en la primera pull request."
      : algunaLista
        ? null
        : "Ninguna vía local está lista: la verificación local queda pendiente y el CI se valida en la primera pull request.",
    vias,
  };
  return {
    repository,
    defaultBranch,
    baseBranch,
    mode,
    hostUrl,
    organization,
    files,
    secret: { name: SONAR_TOKEN_VAR, result: results[SONAR_TOKEN_VAR] },
    snapshot,
    warnings,
  };
}

// --- reset ---

export async function resetAll({ root, gh: rawGh, env, remote, assetsDir = ASSETS_DIR }) {
  const warnings = [];
  let repository = remote;
  let secretInRepo = null;
  if (env.forgeToken) {
    try {
      repository = (await repoInfo(guardAdmin(rawGh, remote), root)).repository;
      secretInRepo = await secretExists(guardAdmin(rawGh, repository), repository, SONAR_TOKEN_VAR);
    } catch (e) {
      warnings.push(`No se pudo consultar el secreto ${SONAR_TOKEN_VAR}: ${e.missing ? "gh no está instalado." : e.message}`);
    }
  } else {
    warnings.push(`Sin FORGE_TOKEN en el .env no se puede comprobar si ${SONAR_TOKEN_VAR} sigue como secreto del repositorio.`);
  }
  const files = removeFiles({ root, assetsDir });
  for (const f of files) if (f.result === "conservado") warnings.push(`${f.path} está editado o sin la marca de la skill: se conserva.`);
  return {
    repository,
    files,
    secret: { name: SONAR_TOKEN_VAR, enRepo: secretInRepo, pendiente: secretInRepo !== false },
    warnings,
  };
}

// --- analyze ---

// GET a la API de SonarQube. El token va solo en la cabecera. Devuelve {status, body} sin lanzar por 4xx.
export async function sonarGet(fetchFn, path, token, hostUrl) {
  let response;
  try {
    response = await fetchFn(`${hostUrl}${path}`, { method: "GET", headers: { Authorization: `Bearer ${token}`, Accept: "application/json" } });
  } catch {
    return { status: null, body: null };
  }
  let body = null;
  try {
    body = await response.json();
  } catch {
    // sin cuerpo JSON
  }
  return { status: response.status, body };
}

export function parseProperties(text) {
  const values = {};
  for (const raw of String(text).replace(/\r/g, "").split("\n")) {
    const line = raw.trim();
    if (!line || line.startsWith("#") || line.startsWith("!")) continue;
    const eq = line.indexOf("=");
    if (eq === -1) continue;
    values[line.slice(0, eq).trim()] = line.slice(eq + 1).trim();
  }
  return values;
}

// Motivo fijo según el error del scanner: nunca se repite el stdout completo ni el token.
function scanFailure(e) {
  const text = `${e?.stderr ?? ""}\n${e?.message ?? ""}`;
  if (/\b401\b|not authorized|unauthorized|authentication/i.test(text)) return "SonarQube rechazó el token o no autoriza a analizar este proyecto.";
  if (/\b404\b|not found|does not exist/i.test(text)) return "El projectKey no existe en el servidor: revisa sonar.projectKey.";
  if (/ENOTFOUND|ECONNREFUSED|getaddrinfo|network|timed? ?out/i.test(text)) return "El scanner no llegó al servidor: revisa la red y la URL.";
  return "La instantánea falló.";
}

const tail = (text, size = 400) => String(text ?? "").trim().slice(-size);

// Ninguna salida lleva el valor del token.
const redact = (text, token) => (token ? String(text).split(token).join("****") : String(text));

// Lanza el scanner de la vía. Nunca instala nada.
export function localExec(cmd, args, { env, cwd } = {}) {
  return new Promise((resolvePromise, reject) => {
    execFileCb(cmd, args, { env: { ...process.env, ...env }, cwd, maxBuffer: 32 * 1024 * 1024 }, (error, stdout, stderr) => {
      if (!error) return resolvePromise({ stdout, stderr });
      const err = new Error(String(error.message ?? ""));
      err.stdout = String(stdout ?? "");
      err.stderr = String(stderr ?? "");
      reject(err);
    });
  });
}

export async function analyzeAll({ root, opts, env, probe = defaultProbe, exec = localExec, fetchFn = globalThis.fetch }) {
  if (!opts.via) throw new SetupSonarQubeError(`Falta --via: una de ${VIAS.join(", ")}. No se ha llamado a SonarQube.`, 2);
  const token = env.sonarToken;
  if (token === null) throw new SetupSonarQubeError(`Falta ${SONAR_TOKEN_VAR} en el .env. No se ha llamado a SonarQube.`, 2);
  const properties = readIfExists(join(root, PROPERTIES_REL));
  if (properties === null) throw new SetupSonarQubeError(`Falta ${PROPERTIES_REL} en la raíz: lanza apply antes de analyze.`, 2);
  const props = parseProperties(properties);
  const projectKey = props["sonar.projectKey"];
  if (!projectKey) throw new SetupSonarQubeError(`${PROPERTIES_REL} no declara sonar.projectKey.`, 2);
  const hostUrl = opts.hostUrl ? validateHostUrl(opts.hostUrl, "La URL de --host-url") : env.hostUrl ? validateHostUrl(env.hostUrl, `La ${HOST_URL_VAR} del .env`) : CLOUD_URL;
  const organization = props["sonar.organization"] ?? null;
  if (hostUrl === CLOUD_URL && !organization) {
    throw new SetupSonarQubeError(
      `${PROPERTIES_REL} no declara sonar.organization y no hay --host-url ni ${HOST_URL_VAR} en el .env: el análisis va a SonarCloud y la organización es obligatoria.`,
      2,
    );
  }
  if (typeof fetchFn !== "function") throw new SetupSonarQubeError("Este Node no trae fetch: usa Node 24 o superior.", 3);

  // Validación de punta a punta antes de subir: token y proyecto contra la API, sin subir nada.
  const me = await sonarGet(fetchFn, "/api/authentication/validate", token, hostUrl);
  if (me.status === null) throw new SetupSonarQubeError(`No se pudo contactar con ${hostUrl} (error de red). Revisa la conexión y la URL.`, 6);
  if (me.status !== 200 || me.body?.valid !== true) {
    throw new SetupSonarQubeError(`SonarQube rechazó el token (HTTP ${me.status}): regenera el token, actualiza el .env y repite analyze. Nada se ha subido.`, 6);
  }
  const project = await sonarGet(fetchFn, `/api/components/show?component=${encodeURIComponent(projectKey)}`, token, hostUrl);
  if (project.status === null) throw new SetupSonarQubeError(`No se pudo contactar con ${hostUrl} (error de red). Revisa la conexión y la URL.`, 6);
  if (project.status === 404) {
    throw new SetupSonarQubeError(`El projectKey «${projectKey}» no existe en ${hostUrl}: revisa sonar.projectKey. Nada se ha subido.`, 6);
  }
  if (project.status !== 200) {
    throw new SetupSonarQubeError(`El token no ve el proyecto «${projectKey}» (HTTP ${project.status}). Revisa el projectKey y los permisos del token. Nada se ha subido.`, 6);
  }

  const vias = await viasState(probe);
  const via = vias.find((v) => v.via === opts.via);
  if (!via.lista) throw new SetupSonarQubeError(`La vía ${opts.via} no está lista: ${via.motivo} No se ha llamado al scanner.`, 6);

  const childEnv = { [SONAR_TOKEN_VAR]: token, [HOST_URL_VAR]: hostUrl };
  try {
    if (opts.via === "docker") {
      const mountRoot = process.platform === "win32" ? root.replace(/\\/g, "/") : root;
      await exec("docker", ["run", "--rm", "-v", `${mountRoot}:/usr/src`, "-e", SONAR_TOKEN_VAR, "-e", HOST_URL_VAR, DOCKER_IMAGE], {
        env: childEnv,
        cwd: root,
      });
    } else if (opts.via === "npx") {
      await exec("npx", ["--yes", "@sonar/scan"], { env: childEnv, cwd: root });
    } else {
      await exec("sonar-scanner", [], { env: childEnv, cwd: root });
    }
  } catch (e) {
    throw new SetupSonarQubeError(`${scanFailure(e)}\n${redact(tail(e.stderr || e.message), token)}\nLo escrito por apply queda en pie.`, 6);
  }
  return {
    ok: true,
    via: opts.via,
    hostUrl,
    projectKey,
    organization,
    nota: "Instantánea enviada: el dashboard de Sonar queda poblado desde el primer día.",
  };
}

// --- Entrada ---

async function resolveRoot(opts) {
  if (opts.root) return resolve(opts.root);
  try {
    const { stdout } = await execFile("git", ["rev-parse", "--show-toplevel"], { cwd: process.cwd() });
    return stdout.trim() || process.cwd();
  } catch {
    return process.cwd();
  }
}

export async function run(argv, { exec = defaultExec, probe = defaultProbe, local = localExec, fetchFn = globalThis.fetch } = {}) {
  const opts = parseArgs(argv);
  if (!["detect", "apply", "reset", "analyze"].includes(opts.command)) throw new SetupSonarQubeError(USAGE, 2);
  const root = await resolveRoot(opts);
  const env = loadEnv(root);
  // analyze es local: no necesita remoto de GitHub ni gh.
  if (opts.command === "analyze") return JSON.stringify(await analyzeAll({ root, opts, env, probe, exec: local, fetchFn }), null, 2);
  const remote = await remoteRepository(root);
  const gh = makeGh({ token: env.forgeToken, exec, root });
  if (opts.command === "reset") return JSON.stringify(await resetAll({ root, gh, env, remote }), null, 2);
  if (opts.command === "apply") return JSON.stringify(await applyAll({ root, gh, opts, env, remote, probe }), null, 2);
  return JSON.stringify(await detectAll({ root, gh, remote, env, probe }), null, 2);
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  run(process.argv.slice(2))
    .then((out) => {
      console.log(out);
    })
    .catch((e) => {
      console.error(e.message);
      process.exit(e instanceof SetupSonarQubeError ? e.code : 1);
    });
}
