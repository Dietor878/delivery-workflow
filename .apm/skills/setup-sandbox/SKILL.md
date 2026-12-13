---
name: setup-sandbox
description: "Activa el sandbox preestablecido en la copia: muestra el diff, aplica al confirmarlo y verifica. Úsala tras `apm install` o `apm update` en las herramientas con local en el proyecto; si no puede escribir, da el comando."
---

### Herramienta: SETUP_SANDBOX

- **Descripción**: Úsala tras `apm install` para dejar el sandbox preestablecido en la copia de la persona. Solo toca las herramientas que tienen local en el proyecto: Claude Code (`.claude/agents` o `.claude/skills`), Cursor (`.cursor/agents`), Codex (`.codex/agents` o `.codex`) y opencode (`.opencode/agents` u `opencode.json`). Si solo hay local de Claude, solo escribe `.claude/settings.local.json`. No pregunta qué herramienta usa: esa decisión ya está en su local. No da por hecho que el sandbox esté activado de forma global: cada preset activa el sandbox de su herramienta en el fichero local. No lee `~/.claude`, `~/.cursor` ni `~/.codex`. No cambia `origin`.
- **Quién ejecuta cada orden**: lanzas tú `detect` y `apply`. Si `apply` no puede escribir, reintenta fuera del sandbox con aprobación y, si tampoco puede, la persona lo lanza a mano (ver el flujo).
- **Comando**: `node "<carpeta de esta skill>/scripts/setup-sandbox.mjs" ORDEN [OPCIONES]`, desde la raíz del repositorio.

La carpeta de esta skill es la que contiene este `SKILL.md`. Rutas por herramienta: `delivery-workflow/references/tool-paths.md`. Un dominio extra, un socket Unix, pasar `origin` a HTTPS o un permiso `shell` que bloquea un comando es `/expand-sandbox`.

#### Especificación de Argumentos

1. **Orden** _(Obligatorio)_:
   - `detect`: no escribe nada. Devuelve `scope` (qué herramientas cubre y cuáles omite, con el motivo), por fichero `result` (`nuevo`, `cambiado`, `igual`, `versionado` u `omitido`: opencode en formato V1 no se escribe), el `diff` y `notes`; `applyCommand`, el comando exacto de `apply` con las opciones que recibió; y el estado de `.gitignore`. Acepta las mismas opciones que `apply`. Nunca escribe credenciales de `origin`: las quita de la URL.
   - `apply`: escribe los ficheros de las herramientas de `scope.tools`. Fusiona con lo que ya hay: conserva las demás claves y las entradas de las listas. Escribe todos los ficheros o ninguno. Repetirlo da `igual`.
2. **`--gitignore`** _(Opcional)_: añade a `.gitignore` los ficheros que su `.gitignore` no excluye.
3. **`--target claude|cursor|codex|opencode`** _(Opcional)_: una sola herramienta. Por defecto, las que tengan local. Si la herramienta pedida no tiene local, el script sale con código 3. No lo añadas por tu cuenta: el valor por defecto ya cubre lo instalado.
4. **`--root RUTA`** _(Opcional)_: raíz del proyecto.

#### Qué escribe

Cada preset activa el sandbox de su herramienta, porque la persona no lo tiene global. El preset nunca cambia una elección de la persona: si una clave ya tiene otro valor (por ejemplo `sandbox.enabled: false` o `type: "insecure_none"`), no se toca y `notes` lo dice.

- **Claude Code** (`.claude/settings.local.json`): `sandbox.enabled: true` y `sandbox.network.allowedDomains`. No fija `autoAllowBashIfSandboxed`, así que queda en `false` y Claude pedirá confirmación por comando sandboxed.
- **Cursor** (`.cursor/sandbox.json`): `type: "workspace_readwrite"`, `networkPolicy.default: "deny"` y `networkPolicy.allow`.
- **Codex** (`.codex/config.toml`): `default_permissions = "github-net"`, `[features] network_proxy = true` y el perfil `[permissions.github-net]` con `extends = ":workspace"`, `network.enabled = true` y `"host" = "allow"` en `network.domains`. Si el fichero ya existe, solo se añade lo que falta. No escribe `sandbox_mode`.
- **opencode** (`opencode.json`): reglas `shell` en `permissions` (formato V2), tomadas de `OPENCODE_RULES`. Por defecto `shell *` pide confirmación (`ask`). Permite (`allow`): `git status`, `git diff`, `git add`, `git commit`, `git fetch`, `git pull`, `git checkout`, `git branch`, `git merge`, `git rev-parse`, `git log`, `git show`, `git show-ref`, `git symbolic-ref`, `git cat-file`, `git remote`, `git read-tree`, `git switch`, `git worktree`, `git -C`, `node`, `bash`, `gh`, `npm`, `mktemp`, `apm install`, `apm approve` y `opencode models`. Pide confirmación (`ask`): `rm`, `git push`, `git reset --hard` y `git clean`, y sus formas con `git -C <ruta>` (`push`, `reset --hard` y `clean`, con o sin argumentos después). El bloque del preset va delante de las reglas que ya tenga la persona, y una regla suya igual a una del preset queda una sola vez, en la posición del preset. En opencode gana la última que coincide, así que una regla suya al final puede permitir push u otra cosa. opencode no tiene sandbox de sistema: estas reglas acotan con permisos, no aíslan el proceso. Si el fichero usa el formato V1 (`permission`), no se escribe y `notes` lo dice.
- **Dominios**: con forge GitHub, `api.github.com` y `github.com`. Con forge GitLab (`GIT_WORKFLOW_FORGE=gitlab` o `origin` en `gitlab.com`), el host de `origin` y, si hay `GIT_WORKFLOW_FORGE_URL`, el host de esa URL; si difieren, los dos. Además, en todas las herramientas: `registry.npmjs.org` (npm), `nodejs.org` (cabeceras de Node para módulos nativos), `pypi.org` y `files.pythonhosted.org` (pip). Sin comodines.
- **Versionados**: si un fichero destino ya está en git, `result` es `versionado`, no se escribe y `notes` avisa. `.gitignore` no lo saca de git.
- **Nunca**: configs en `~/.claude`, `~/.cursor` o `~/.codex`, `failIfUnavailable`, `permissions.allow`/`ask` de Claude, `verify`, watchman, ni cambio de `origin`.

#### Reglas de Invocación Críticas

- **Tú hablas, el script no**: El script nunca pregunta. Las preguntas las haces tú y le pasas las respuestas con las opciones.
- **Nunca escribas a mano** los ficheros de sandbox, ni con la herramienta de edición ni con otro comando. Si `apply` no puede escribir, el script es el único que escribe.
- **Flujo**:
  1. Lanza `detect`. Si sale con código 3 porque no hay local de ninguna herramienta, dile a la persona que ejecute `apm install`.
  2. Di qué cubre esta orden: lista `scope.tools` y, en `scope.skipped`, las herramientas que omite y por qué («sin local en el proyecto»). Si la persona usa una herramienta que sale como omitida, dile que ejecute `apm install` antes.
  3. Enseña el `diff` de cada fichero con `result` distinto de `igual`, y las `notes` de cada uno. Di que los ficheros no se versionan: son de su copia.
  4. Si `gitignore.missing` no está vacío, enseña `gitignore.diff` y pregunta si se añade. Si dice que sí, vuelve a lanzar `detect --gitignore` para que `applyCommand` lo lleve. Repite sus `notes`.
  5. Pregunta **una vez** si aplica.
  6. Con el sí, lanza `applyCommand` desde la raíz del proyecto, con tu herramienta de shell. Según el resultado:
     - **Sale con 0**: lanza `detect` otra vez. Todos los ficheros de `scope.tools` deben dar `igual`, salvo los `versionado` y los `omitido`: no se escriben y lo dicen en `notes`. Muestra una tabla con herramienta, fichero y `result`, y el resultado de `.gitignore`.
     - **Sale con 5 y el mensaje habla de permisos (`EPERM`, `EACCES` o «fuera de la sesión»)**: el sandbox de esta sesión impide escribir. Vuelve a lanzar el mismo comando una sola vez pidiendo que se ejecute fuera del sandbox, con la confirmación que ofrezca la herramienta, para que la persona lo apruebe. No insistas más allá de ese intento.
     - **Falla otra vez, la persona rechaza la aprobación, o sale con otro código**: no escribas nada a mano. Informa del código y del mensaje del script, y da la alternativa manual: el `applyCommand` de ese `detect`, tal cual, lanzado desde la raíz del proyecto en una terminal fuera de la sesión de Claude Code. Pídele que te pegue la salida y que lance `detect`: tiene que dar `igual` en cada fichero de `scope.tools`.
  7. Tras aplicar, di que el sandbox se aplica desde la siguiente sesión de cada herramienta. En Claude Code, eso significa abrir una sesión nueva.
  8. Deja como comprobación manual lo que el script no puede ver:
     - **Cursor**: en Settings > Agents > Approvals & Execution, el modo de ejecución debe ser **Auto-review (with Sandbox)** o **Allowlist (with Sandbox)**; sin sandbox, `.cursor/sandbox.json` no se aplica. En el ajuste de red de los comandos del sandbox, el modo debe ser **sandbox.json + Defaults** (el de por defecto): `sandbox.json Only` deja fuera los defaults de Cursor. Si `~/.cursor/permissions.json` tiene un `terminalAllowlist` no vacío, según reportes de la comunidad Auto-review no aparece: revísalo.
     - **Claude Code**: abre una sesión nueva y comprueba que el sandbox está activo (`/sandbox` lo muestra).
     - **Codex**: que el perfil `github-net` aparece activo al arrancar.
     - **opencode**: que la versión instalada usa el formato V2 (`permissions`).
- **Secretos**: El script no imprime tokens; quita las credenciales de la URL de `origin`. Si una salida trae un secreto, no lo repitas. Lee `GIT_WORKFLOW_FORGE` y `GIT_WORKFLOW_FORGE_URL` del entorno o del `.env`; no lee `FORGE_TOKEN`, `GITLAB_TOKEN` ni `GITHUB_TOKEN`.
- **Procesamiento de respuestas**: El script escribe JSON si sale con 0. Si sale con otro código, escribe el error en la salida de error. 1 es una ruta fuera del proyecto o un error no previsto, 2 es un argumento mal escrito, 3 es un JSON o TOML inválido, una clave que no es lista ni objeto, o falta el local de las herramientas. En esos casos no se ha escrito nada. 5 es un fallo al escribir: el mensaje dice qué se escribió y qué no, y si es de permisos, la alternativa de terminal del paso 6.
