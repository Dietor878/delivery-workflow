---
name: manage-branch
description: "Crea la rama `número-tipo-descripcion` desde la base, o un worktree con `--worktree`. Úsala al empezar; para commits, `commit-changes`, y para la PR, `manage-pr`."
---

### Herramienta: MANAGE_BRANCH

- **Descripción**: Úsala cuando hay que abrir la rama `número-tipo-descripcion`. Sin base, sale de la rama base detectada. Para guardar un commit o abrir la pull request, usa `manage-commit` y `manage-pr`.
- **Comando de Terminal**: `bash "<carpeta de esta skill>/scripts/manage-branch.sh" "[NUMERO]" "[TIPO]" "[DESCRIPCION]" "[BASE]" [--worktree[=RUTA]]`

El comando se lanza desde la raíz del repositorio git. La carpeta de esta skill es la que contiene este `SKILL.md`. Rutas por herramienta: `delivery-workflow/references/tool-paths.md`.

#### Especificación de Argumentos

1. **NUMERO** _(Obligatorio)_: El número de la issue, solo dígitos.
2. **TIPO** _(Obligatorio)_: El tipo de la tarea: `feat`, `fix`, `docs`, `refactor`, `test`, `chore` o `knowledge`. El script rechaza cualquier otro.
3. **DESCRIPCION** _(Obligatorio)_: Palabras en inglés, en minúsculas, separadas por guiones. Sin espacios.
4. **BASE** _(Opcional)_: La rama de partida, local (`main`) o remota (`origin/main`). Si no se pasa, el script usa la rama base: `GIT_WORKFLOW_BASE` si está definida, si no `staging` si existe en `origin`, y si no la rama por defecto del remoto.
5. **`--worktree[=RUTA]`** _(Opcional)_: Crea la rama en un worktree aparte y deja la copia actual en su rama. La ruta por defecto es `../<repositorio>-<NUMERO>`; una `RUTA` relativa cuenta desde la raíz del repositorio. Copia al worktree los ficheros que git ignora en `.claude`, `.agents`, `.opencode`, `.cursor`, `.codex` y `opencode.json` (los agentes y las skills que dejó `apm install`), salvo las carpetas `worktrees` de las herramientas. Enlaza el `.env` de la copia principal si el sistema crea un enlace simbólico real. Si Git Bash lo copia como fichero normal, elimina esa copia: los scripts del forge leen el `.env` de la copia principal desde el worktree. Lo usa el momento «Lote» del orquestador.

El nombre resultante es `número-tipo-descripcion`.

#### Reglas de Invocación Críticas

- **Escapado de caracteres**: Si un argumento contiene comillas dobles (`"`), escápalas como `\"`.
- **Procesamiento de respuestas**: El script escribe el nombre de la rama y la base usada. Si el código de salida no es 0, lee el error. Si la rama ya existía, el script se queda en ella: sigue desde ahí.
- **Con `--worktree`**: La última línea es `Worktree: RUTA`, con la ruta absoluta del worktree. Antes dice qué copió y, si encuentra un lockfile, `Dependencias: COMANDO` con la orden que instala las dependencias (`npm ci`, `pnpm install --frozen-lockfile`, `yarn install --frozen-lockfile`, `bun install --frozen-lockfile`, `uv sync` o `poetry install`): lánzala dentro del worktree. Si la rama ya estaba en un worktree, sale con 0 y da su ruta. Si la ruta existe y no es el worktree de la rama, sale con 1 sin crear nada.
