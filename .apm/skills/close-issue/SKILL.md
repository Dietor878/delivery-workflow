---
name: close-issue
description: "Cierra o reabre una issue a petición de la persona. Úsala cuando lo pida; al fusionar con `Closes #N` en la rama por defecto, la issue se cierra sola."
---

### Herramienta: CLOSE_ISSUE

- **Descripción**: Cierra o reabre una issue cuando la persona lo pide. Al terminar una tarea no hace falta usarla si la pull request con `Closes #N` se fusiona en la rama por defecto del repositorio: la issue se cierra sola. Fusionar en otra rama, como `staging` cuando la rama por defecto es `main`, la deja abierta.
- **Forge**: Antes de llamar, `node "<carpeta de esta skill>/scripts/gitlab.mjs" forge` escribe `github` o `gitlab`. Con `github`, usa los comandos de esta skill con `gh.sh`. Con `gitlab`, los de «En GitLab».
- **GitHub**: `bash "<carpeta de esta skill>/scripts/gh.sh" ARGUMENTOS`, desde la raíz del repositorio git. Lanza `gh` con el `FORGE_TOKEN` del `.env` del proyecto. Usa siempre este script: así la acción queda a nombre de la cuenta del token.
- **Estado**: `bash "<carpeta de esta skill>/scripts/gh.sh" issue view N --json state --jq .state`.
- **Cerrar**: `bash "<carpeta de esta skill>/scripts/gh.sh" issue close N --reason "[MOTIVO]"`.
- **Reabrir**: `bash "<carpeta de esta skill>/scripts/gh.sh" issue reopen N`.

La carpeta de esta skill es la que contiene este `SKILL.md`. Rutas por herramienta: `delivery-workflow/references/tool-paths.md`.

#### En GitLab

Abajo, `gitlab.mjs` es `node "<carpeta de esta skill>/scripts/gitlab.mjs"`, desde la raíz del repositorio git. Usa el `FORGE_TOKEN` del `.env` del proyecto. La pull request es el merge request.

- **Estado**: `gitlab.mjs issue state N` escribe `OPEN` o `CLOSED`.
- **Cerrar**: `gitlab.mjs issue close N "[MOTIVO]"`. GitLab no guarda el motivo: el comando cierra la issue y lo dice.
- **Reabrir**: `gitlab.mjs issue reopen N`.

#### Especificación de Argumentos

1. **Issue** _(Obligatorio)_: El número de la issue.
2. **Acción** _(Obligatorio)_: `cerrar` o `reabrir`.
3. **Motivo** _(Opcional, solo al cerrar)_: `completed` o `not planned`. Por defecto, `completed`.

#### Reglas de Invocación Críticas

- **Estado previo**: Lee el estado antes de actuar. Si ya está en el estado pedido, dilo y deja la issue como está.
- **Motivo**: Al cerrar, usa solo `completed` o `not planned`.
- **Procesamiento de respuestas**: Confirma el estado final leyéndolo de nuevo. Si falla, comunica el error.
