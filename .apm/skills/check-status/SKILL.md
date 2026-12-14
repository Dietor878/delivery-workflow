---
name: check-status
description: "Resume rama, modo, token del forge, requisitos y cambios sin commit antes de elegir el momento. Úsala al empezar una tarea o cuando el flujo necesite comprobar el estado."
---

### Herramienta: CHECK_STATUS

- **Descripción**: Úsala cuando necesites saber la rama actual, la rama base, el modo de trabajo, si hay cambios sin commit, si la rama sigue a un remoto, si el `.env` del proyecto tiene el token del forge, de qué cuenta es, si está Node 24+, si OpenCode es 2.4.3 o superior cuando hay CLI, y si los agentes tienen modelo.

- **Comando de Terminal**: `bash "<carpeta de esta skill>/scripts/check-status.sh"`

El comando se lanza desde la raíz del repositorio git. La carpeta de esta skill es la que contiene este `SKILL.md`. Rutas por herramienta: `delivery-workflow/references/tool-paths.md`.

#### Especificación de Argumentos

No recibe argumentos.

#### Reglas de Invocación Críticas

- **Procesamiento de respuestas**: El script escribe, en este orden, el repositorio, la rama, la rama base, el modo (`Mode:`, y en simple mode `Rama por defecto:`), el token de GitHub y GitHub CLI (en GitLab, `Forge:` con el host, el token de GitLab y la cuenta), Node, OpenCode solo si la herramienta activa es opencode y el comando está en el PATH (`OpenCode:`: la versión, o que hace falta 2.4.3 o superior), los modelos de los agentes de la herramienta activa (`Modelos:`: sin configurar, configurado, desincronizado, configurado pero ningún agente lleva modelo (heredan el del chat) o no se pudo comprobar; si `GIT_WORKFLOW_TOOL` no es válido, dice cómo corregirlo), el remoto con los commits por subir y por bajar, el último commit, la pull request abierta de esta rama si hay token (número, `reviewDecision` e issue de `Closes #N`), los ficheros preparados, los modificados sin preparar y los que no tienen seguimiento. Si el código de salida no es 0, lee el error y comunícalo. Toma la rama y los ficheros solo de la salida del script. Si la línea de la pull request dice `CHANGES_REQUESTED` y una issue, el momento es cambios pedidos.
- **Modo**: Sale de `.delivery-workflow.yml`, en la raíz de `origin/staging` (sin `staging` en `origin`, de la rama base de `origin`), y no de la copia local: da igual la rama en la que se esté. Lleva una sola línea `mode: team` o `mode: simple`, con comillas o comentarios si se quiere. Sin fichero, el modo es `team`; si el fichero solo está en la copia local, la línea lo dice. `Mode: team` y `Mode: simple` son las dos líneas correctas: cualquier otra dice qué falta, y el flujo para. En simple mode, la línea `Pull request:` es la abierta de `staging` a la rama por defecto, se esté en la rama que se esté; si dice «no se pudo consultar», no des por hecho que no hay ninguna.
- **Forge**: Sale de `GIT_WORKFLOW_FORGE` (`github` o `gitlab`), del entorno o del `.env`. Sin ella, un `origin` en `gitlab.com` es GitLab y cualquier otro host es GitHub. En una instancia propia de GitLab se declara `GIT_WORKFLOW_FORGE=gitlab`, y `GIT_WORKFLOW_FORGE_URL` da la dirección `https://` cuando la web no está en el host de `origin`. El token del forge es `FORGE_TOKEN`; `GITHUB_TOKEN` y `GITLAB_TOKEN` valen si no está.
- **Cambios pedidos en GitLab**: La línea dice `CHANGES_REQUESTED` si un revisor pidió cambios o si queda sin resolver un hilo abierto por alguien distinto del autor. Sigue así hasta que se resuelve. Dice `APPROVED` con alguna aprobación y ninguna pendiente.
- **Forks en GitLab**: No se admiten. Si sale el aviso de fork, comunícalo: el flujo no ve ni abre merge requests hacia el proyecto original.
- **Si falla algo en GitLab**: Si falta `FORGE_TOKEN`, la persona lo añade al `.env`, que va en `.gitignore`, con un token propio con permiso `api`. Si faltan `curl` o Node, pide que los instale. La sesión de `glab` y las variables del entorno con tokens no cuentan.
- **Si una línea `Forge:` trae un error**: Comunícalo antes de seguir.
- **Si la rama base no se detecta**: Pide a la persona que defina `GIT_WORKFLOW_BASE` con el nombre de su rama base.
- **Si falta el token del forge**: Repite a la persona el error del script. Falta `FORGE_TOKEN` en el `.env` con un token de su cuenta; en GitHub todo lo que lo toca va a fallar y en GitLab el token necesita permiso `api` (véase arriba). El `.env` va en `.gitignore`. Los scripts leen el `.env` en cada llamada: no cuentan la sesión de `gh`/`glab` ni variables del entorno.
- **Si el forge rechaza el token**: En GitHub, la línea `GitHub CLI` dice que GitHub rechaza el token del `.env` solo ante `Bad credentials`. En GitLab, la línea `GitLab:` dice que GitLab rechaza el token. Pide a la persona que cree otro token y lo cambie en el `.env`.
- **Si la red está bloqueada**: En GitHub, la línea `GitHub CLI` dice que la red está bloqueada y no se pudo conectar con GitHub. En GitLab, un fallo de red al comprobar la cuenta sale en `GitLab:` o en `Forge:`. En los dos casos el token del `.env` no se ha comprobado: no pidas otro. Di que compruebe la red o que el sandbox permita el host del forge (`/setup-sandbox` lo deja en la allowlist; `/expand-sandbox` añade un host si hace falta).
- **Si no se pudo comprobar la cuenta**: En GitHub, cualquier otro error de `gh api user` se repite tal cual en `GitHub CLI:`. En GitLab, el mensaje de `GitLab:` que no sea rechazo de token ni fallo de red. No pidas otro token.
- **Si `Modelos:` dice «sin configurar» o «desincronizado»**: No es un error y no bloquea nada. Dilo una vez: los agentes usan el modelo del chat, y para elegir uno la persona ejecuta `/configure-models` (tras `apm install` o `apm update` se vuelven a poner las líneas de modelo que `apm install` borra). Si dice «no se pudo comprobar», sigue. Si la línea dice que los agentes de opencode aún llevan `skills:`, di además que ejecute `/configure-models` antes de usar el flujo: un proveedor `openai-compatible` puede rechazar ese campo.
- **Si falta `gh` (en GitHub) o Node 24+**: La issue, la pull request, las etiquetas, la spec en la issue y la caché de revisores van a fallar. Pide a la persona que los instale antes de dejar la tarea escrita. `gh` sigue siendo obligatorio en GitHub.
- **`gh` anterior a 2.82.1 (GitHub)**: si `gh` está instalado y `gh version` se puede leer y es menor que `2.82.1`, avisa que hay que actualizar: `gh pr edit` falla en versiones antiguas. El resto de la salida y el código de salida no cambian. A `2.82.1` o más no avisa. Si no se puede leer la versión, tampoco. `gh` sigue siendo obligatorio en GitHub. En GitLab no hay este aviso.
- **Si `OpenCode:` pide 2.4.3 o superior**: Solo aplica en opencode. No es un error y no bloquea nada. Dilo una vez: la persona tiene que actualizar OpenCode a 2.4.3 o superior. Sin línea `OpenCode:`, o no trabajas en opencode o el comando no está en el PATH: no lo pidas en otras herramientas.
- **Si `Modelos:` dice que `GIT_WORKFLOW_TOOL` no es válido**: No bloquea el resto de la salida. Dilo una vez: corregir `GIT_WORKFLOW_TOOL` en el `.env` o en el entorno con `opencode|claude|cursor|codex`.
