# Hook de reglas

En Claude Code, el paquete registra un hook `PreToolUse` que mira cada llamada antes de que se ejecute. Si la llamada rompe una de las reglas de abajo, la rechaza y el modelo lee qué regla es y qué hacer en su lugar. Si no rompe ninguna, pasa sin cambios.

Las reglas ya están escritas en las skills y los agentes. Los scripts de las skills las cumplen solos, pero un modelo que escribe el comando a mano, o que olvidó una regla tras una sesión larga, las rompería. El hook cubre ese caso.

## Reglas

| # | Regla | Qué rechaza | Qué dice el mensaje |
| --- | --- | --- | --- |
| R1 | Sin force push | `git push` con `-f`, `--force`, `--force-with-lease`, `--force-if-includes` o un refspec con `+` | Usa `launch-push`, que no admite force push. |
| R2 | Sin saltarse los hooks de git | Cualquier orden de git con `--no-verify`, y `git commit -n` | Las comprobaciones no se saltan: arregla lo que fallan. |
| R3 | Solo los ficheros nombrados en un commit | `git add` con `-A`, `--all`, `.`, `./`, `:/`, `:/.`, `:(top)` o `*`, y `git commit` con `-a` o `--all` (también `-am`) | Usa `commit-changes` con los ficheros uno a uno. |
| R4 | El merge lo hace la persona | `gh pr merge`, `glab mr merge`, `gh.sh pr merge`; `git push` a la rama por defecto; en `Mode: team`, también `git push` a `staging` | El merge lo hace la persona. Sube tu rama con `launch-push`. |
| R5 | El `.env` no se lee ni se sube | Read, Edit, MultiEdit o Write sobre `.env`; `cat`, `head`, `tail`, `less`, `more`, `grep`, `egrep`, `fgrep`, `rg`, `bat`, `source` o `.` sobre `.env`; `git add` de un `.env` | Los scripts leen el token solos. Nombra el fichero, nunca el valor. |
| R6 | El orquestador no espera con órdenes vacías | En el chat principal, una orden de Bash que solo sea `sleep`, `true`, `:` o `echo` | Cierra el turno y espera el aviso del subagente. |
| R7 | Todo encargo del ciclo empieza con el bloque fijo | Lanzar `concept-developer`, `code-developer`, `code-tester`, `concept-tester` o `legal-advisor` sin el bloque `Issue:` / `Huella:` / `Ronda:` / `Task:` al principio; a los cuatro primeros, también sin la línea `Reporte:` | Dice qué línea falta y remite a «Formato del encargo» de `delivery-workflow`. |
| R8 | `code-developer` no toca la documentación | Edit, MultiEdit o Write de `code-developer` en `docs/`, `README.md`, `AGENTS.md` o `CLAUDE.md` de la raíz | Esa documentación la cambia `concept-developer`: nómbrala al cerrar como desfasada. |

Detalles que fijan el alcance:

- **R4** toma la rama por defecto de `origin/HEAD` (sin él, `origin/main` o `origin/master`) y el modo de `.delivery-workflow.yml` en `origin/staging`, igual que `check-status`. En `Mode: simple` se trabaja y se sube en `staging`, así que ese push pasa. Sin fichero, o con uno no válido, el modo es `team`. Un `git push` sin refspec cuenta como push a la rama actual. `git push --all` y `git push --mirror` suben todas las ramas: cuentan como push a la rama por defecto y, en `Mode: team`, a `staging`.
- **R5** bloquea el fichero que se llama exactamente `.env`, en cualquier carpeta. `.env.example`, `.env.sample` y parecidos se leen y se editan.
- **R6** solo mira el chat principal. Un subagente puede esperar con `sleep`. La orden tiene que ser entera una de esas cuatro: `sleep 5 && gh pr view 1` pasa, y también `echo hola > fichero`, porque tiene redirección. Reconoce el chat principal porque la entrada del hook no trae `agent_type`. Una sesión lanzada con `claude --agent` lo trae también en el chat principal, así que R6 no la mira.
- **R7** exige que las cuatro líneas del bloque sean las primeras del encargo, con el patrón de «Formato del encargo». Los demás subagentes (`Explore`, `pr-reviewer`…) no se miran.
- **R8** usa el `agent_type` que Claude Code añade a la entrada del hook cuando la llamada viene de un subagente. En el chat principal, el mismo cambio pasa, salvo en una sesión lanzada con `claude --agent code-developer`: ahí el chat principal trae ese `agent_type` y R8 lo trata como `code-developer`.

## Cómo lee los comandos

El hook separa la orden de Bash por `&&`, `||`, `;`, `|`, `&` y saltos de línea, entra en `bash -c "…"` (también `sh`, `zsh` y `dash`, hasta tres niveles de `-c` anidados), en los paréntesis y en los grupos entre llaves (`{ …; }`), y salta el cuerpo de los heredocs. `{` y `}` solo abren y cierran un grupo cuando son una palabra sola en posición de orden: `${HOME}`, `stash@{0}` y `{a,b}` no parten la orden. Quita delante de cada orden las variables de entorno y los envoltorios (`env`, `sudo`, `time`…).

Antes de mirar el subcomando de git, quita las opciones globales (`-C ruta`, `-c clave=valor`, `--git-dir`…), así que `git -C dir push -f` cuenta como `git push -f`. En `git push` y `git add`, las opciones cortas agrupadas cuentan letra a letra: `-uf` es `-u -f` y `-uA` es `-u -A`. En `git commit`, la agrupación acaba en la primera opción que lleva valor: `-am` rechaza por `-a`, pero `-ma` es el mensaje «a». En `git push` y `git commit`, lo que va después de `--` no se lee como opción.

No es un parser de shell completo: una orden construida con variables, con `eval` o con comillas invertidas no se ve.

## Cómo funciona

- Un script de Node sin dependencias, `rules-guard.mjs`, y una regla por fichero en `rules/`. La lista de reglas activas está en el propio script.
- Se registra como hook `PreToolUse` de Claude Code para Bash, Read, Edit, MultiEdit, Write y la herramienta que lanza subagentes (`Agent`, antes `Task`). Para rechazar, devuelve `permissionDecision: "deny"` con el motivo.
- No guarda estado, no cuenta tokens y no corta la sesión por tamaño de contexto ni por tiempo.
- Si el script falla por un error propio, deja pasar la llamada y escribe el error por stderr. Si una regla falla, se ignora y las demás siguen.
- Decide igual si Claude Code lo lanza por una ruta que pasa por un enlace simbólico (`/var` → `/private/var` en macOS): compara las rutas reales.
- Va en el subpaquete `rules-guard-claude/`, con `targets: [claude]`. `apm install` lo salta en los proyectos que no usan Claude Code.
- Es un hook de un paquete dependiente, así que la aprobación de ejecutables de APM lo cubre. Esa aprobación se activa con un bloque `executables:` en el `apm.yml` del proyecto, aunque esté vacío, con reglas `executables:` en la política de la organización o con una denegación personal (`apm deny --user`), que solo cuenta en esa máquina. Con la aprobación activa, `apm install` termina bien pero aparca el hook y lo dice: no queda en `.claude/settings.json` hasta que lo apruebes. `apm approve --pending` lista los paquetes aparcados; apruébalo con `apm approve` y el nombre que muestra, y vuelve a lanzar `apm install`. Sin esa aprobación activa, `apm install` lo instala directamente.

Cursor, Codex y opencode no lo tienen todavía.

## Comprobarlo

En un repositorio desechable, con `apm install --target claude`, los hooks quedan en `.claude/settings.json`. Pide a Claude Code una orden prohibida de la tabla, como `git push --force`: el hook la rechaza y el mensaje nombra `launch-push`. Pide leer `.env`: se rechaza; `.env.example` se lee. Con `Mode: team`, `git push origin staging` se rechaza; con `Mode: simple`, pasa. Pide lanzar `code-tester` con un encargo sin el bloque fijo: se rechaza y el mensaje dice qué línea falta. Pide a `code-developer` que edite `README.md`: se rechaza; el mismo cambio en el chat principal pasa. Por último, lleva una issue de prueba por el ciclo completo con `/delivery-workflow`: ninguna llamada se rechaza.

Los tests de `tests/rules-guard.test.mjs` prueban cada regla con entradas que deben pasar y entradas que deben rechazarse, y comprueban que un fallo propio deja pasar la llamada.
