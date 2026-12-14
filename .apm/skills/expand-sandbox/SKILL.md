---
name: expand-sandbox
description: "Diagnostica un fallo del sandbox y, con confirmación, fusiona el cambio mínimo: dominio, socket Unix en Claude u `origin` HTTPS. Úsala cuando un comando falle por el sandbox; para la allowlist inicial está `setup-sandbox`."
---

### Herramienta: EXPAND_SANDBOX

- **Descripción**: Úsala cuando un comando falle por el sandbox. Diagnostica el fallo, explica la clave en cada herramienta presente y, si la persona acepta, fusiona solo ese cambio. No configura la allowlist inicial: eso es `/setup-sandbox`.
- **Quién ejecuta cada orden**: tú lanzas `detect` y, con la confirmación de la persona, `apply`. `allow` es alias de `apply` y `diagnose` de `detect`. **Nunca escribas a mano** los ficheros de sandbox: si `apply` no puede escribir, sigue el flujo de los pasos 6 y 7.
- **Comando de Terminal**: `node "<carpeta de esta skill>/scripts/expand-sandbox.mjs" ORDEN [OPCIONES]`, desde la raíz del repositorio.

La carpeta de esta skill es la que contiene este `SKILL.md`. Rutas por herramienta: `delivery-workflow/references/tool-paths.md`. El script reutiliza `setup-sandbox.mjs`. opencode no tiene sandbox de dominios ni de sockets: si un comando `shell` falla por una regla de permiso, `detect` lo dice y no escribe nada para opencode.

#### Especificación de Argumentos

1. **Orden** _(Obligatorio)_:
   - `detect` (alias `diagnose`): no escribe nada. Atribuye el cambio (`domain`, `unix-socket` u `origin-https`), devuelve por fichero `result` (`nuevo`, `cambiado`, `igual` o `versionado`), el `diff`, las `keys` de cada herramienta presente y `applyCommand`. Una herramienta no instalada no aparece en `files`. Nunca escribe credenciales de `origin`: las quita de la URL.
   - `apply` (alias `allow`): fusiona solo el cambio aceptado. Escribe todos los ficheros de esa orden o ninguno.
2. **`--domain HOST`** _(Opcional)_: host a fusionar, sin comodines.
3. **`--unix-socket RUTA`** _(Opcional)_: ruta absoluta de un socket Unix, solo en Claude (`sandbox.network.allowUnixSockets`). Tiene que quedar dentro del proyecto.
4. **`--origin-https`** _(Opcional)_: pasa `origin` de SSH a la URL HTTPS que propone `detect`, sin credenciales.
5. **`--error TEXTO`** _(Opcional)_: texto del fallo. Atribuye un host (URL, `ENOTFOUND`, `Could not resolve`, `blocked`), un socket Unix si nombra una ruta de socket, o `origin` SSH si el `detect` de arranque vería `origin.ssh`.
6. **`--target claude|cursor|codex|opencode`** _(Opcional)_: una sola herramienta. Por defecto, las que tengan local. Con `opencode` no escribe nada.
7. **`--root RUTA`** _(Opcional)_: raíz del proyecto.

#### Qué escribe

- **Dominio**: Claude Code `.claude/settings.local.json` → `sandbox.network.allowedDomains`; Cursor `.cursor/sandbox.json` → `networkPolicy.allow`; Codex `.codex/config.toml` → `"host" = "allow"` en `permissions.github-net.network.domains`. El resto de claves se conserva. No escribe `sandbox.enabled`, `failIfUnavailable`, `permissions.allow`/`ask` ni `networkPolicy.default`.
- **Socket Unix**: solo Claude, `sandbox.network.allowUnixSockets`.
- **Origin HTTPS**: `git remote set-url origin` de la copia. Un origin que ya es HTTPS no cambia.

#### Reglas de Invocación Críticas

- **Tú hablas, el script no**: El script nunca pregunta. Las preguntas las haces tú y le pasas las respuestas con las opciones.
- **Flujo**:
  1. Lanza `detect --error` con el texto del fallo, o `detect` con `--domain`, `--unix-socket` o `--origin-https` si ya está claro. Si falla porque no hay carpeta de agentes, dile a la persona que ejecute `apm install`.
  2. Si el script dice que no se puede atribuir el fallo a un host, un socket o un origin SSH, dilo y **no escribas nada**.
  3. Explica la clave de cada herramienta presente (`keys` y las notas): dominio en Claude, Cursor y Codex; socket solo en Claude; HTTPS en `origin`.
  4. Enseña el `diff` de cada fichero con `result` distinto de `igual`. Quita credenciales si aparecen.
  5. Pregunta **una vez** si aplica el cambio mínimo.
  6. Con la confirmación de la persona, lanza el `applyCommand` de ese `detect` desde la raíz del proyecto, con tu herramienta de shell. Si sale con 5 por permisos (`EPERM`, `EACCES` o «fuera de la sesión»), el sandbox de esta sesión impide escribir `.claude/settings.local.json`: vuelve a lanzar el mismo comando una sola vez fuera del sandbox, con la confirmación que ofrezca la herramienta, para que la persona lo apruebe.
  7. Si `apply` sigue fallando, la persona rechaza la aprobación, o sale con otro código, no escribas nada a mano. Informa del mensaje del script y da el `applyCommand`, tal cual, para lanzarlo en una terminal fuera de la sesión de Claude Code. Pídele que te pegue la salida y que lance `detect`: el dominio tiene que dar `igual` en los ficheros afectados.
- **Secretos**: El script no lee `.env` ni imprime tokens; quita las credenciales de la URL de `origin`. Si una salida trae un secreto, no lo repitas.
- **Procesamiento de respuestas**: El script escribe JSON. Si el código de salida no es 0, lee el error y comunícalo: 1 es una ruta fuera del proyecto o un error no previsto, 2 es un argumento mal escrito, 3 es un JSON o TOML inválido, sin agentes, o un fallo que no se puede atribuir. En esos casos no se ha escrito nada. Distinto de 0 si un rename falla: el mensaje dice qué se escribió y qué no, y si el error es de permisos sobre `settings.local.json`, el paso 6 o el 7 de este flujo.
