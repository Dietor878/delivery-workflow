# Monitoreo local con Phoenix

`/setup-phoenix` activa de forma opcional un Phoenix privado en el equipo para ver las trazas del ciclo de agentes. Sin lanzarlo, el paquete no cambia: no hay contenedores, ni hooks de telemetría, ni variables `PHOENIX_*`, ni carpeta `.phoenix/`.

El monitoreo se queda en la máquina. Phoenix 23.0.0 corre en un único contenedor Docker bajo `.phoenix/`, con la imagen fijada por etiqueta y digest, y publica el puerto 6006 solo en `127.0.0.1`. No hay claves ni usuarios: la autenticación está desactivada (`PHOENIX_ENABLE_AUTH=false`), y `PHOENIX_TELEMETRY_ENABLED=false` apaga la analítica del producto. No hay servicio en la nube ni se configura ningún proveedor de modelo para Phoenix. Activar el monitoreo implica Docker.

Dos límites son conocidos y los citan la DPIA y la ficha del sistema: Phoenix no tiene autenticación (quien llegue a `127.0.0.1:6006` en el equipo ve las trazas) y su licencia es Elastic 2.0.

## Cuándo usarlo

**Actívalo cuando** quieras ver una ronda del ciclo que falló o se comporta raro, comparar modelos por latencia y tokens, medir cambios de prompts o de la rúbrica con `eval.mjs`, obtener un borrador de feedback con evidencia enmascarada para este repositorio, o disponer del registro local de trazas con retención de 30 días que citan los documentos de compliance.

## Activar, comprobar y desactivar

La skill habla con la persona; el script no pregunta y escribe JSON por stdout con claves en inglés. Los comandos se lanzan desde la raíz del proyecto con la carpeta instalada de la skill: `.agents/skills/setup-phoenix/` en opencode, Cursor y Codex, o `.claude/skills/setup-phoenix/` en Claude Code.

Para arrancarlo y pararlo directamente, además de `apply` y `reset`:

```bash
docker compose -f .phoenix/docker-compose.yml up -d
docker compose -f .phoenix/docker-compose.yml down
```

Con `PHOENIX_COLLECTOR_ENDPOINT` vacía en el `.env` del proyecto los hooks callan sin borrar nada. La web y la API están en `http://127.0.0.1:6006` y entran sin usuario ni contraseña.

```bash
node "<carpeta de la skill>/scripts/setup-phoenix.mjs" detect --tool claude
node "<carpeta de la skill>/scripts/setup-phoenix.mjs" apply --tool claude
node "<carpeta de la skill>/scripts/setup-phoenix.mjs" reset
node "<carpeta de la skill>/scripts/setup-phoenix.mjs" reset --drop-data
```

`--tool` es obligatorio en `detect` y `apply`: `opencode`, `claude`, `cursor` o `codex`, la misma herramienta que en `apm install --target`. `apply` registra solo el adaptador de esa herramienta y quita los de las otras que la skill registró antes. Si trabajas con dos herramientas en el mismo proyecto, la telemetría va con la última a la que aplicaste. Cursor importa los hooks de `.claude/`: con un único adaptador, y con el de Claude callado dentro de Cursor, los eventos no salen dos veces.

| Orden | Qué hace |
| --- | --- |
| `detect` | Lee sin escribir: Docker, contenedor (con `GET /healthz`), hooks o plugin, allowlist de sandbox, presencia de `PHOENIX_*` sin valores, carpeta `.phoenix/` y retención de 30 días. En OpenCode, `hooks.opencode` comprueba que el plugin carga, que `ctx.event.subscribe` existe y que un envío de prueba real por `node send.mjs` funciona (`registered`, `loaded`, `subscribe`, `testSend`, `sent`, `script`, `reasons`, sin secretos). |
| `apply` | Comprueba Docker antes de escribir; si falta, para sin dejar el monitoreo a medias. Deja en `.phoenix/` el compose, `data/` y un `.gitignore` con `*`, arranca el contenedor, escribe `PHOENIX_COLLECTOR_ENDPOINT` en el `.env`, documenta las variables en `.env.example`, actualiza el sandbox y registra el adaptador. Si el contenedor no arranca, no deja hooks ni variable. |
| `reset` | Quita hooks y plugin, revierte la allowlist de sandbox y retira `PHOENIX_COLLECTOR_ENDPOINT` del `.env`. Conserva los datos y el compose. Con `--tool`, solo quita el adaptador y el sandbox de esa herramienta. |
| `reset --drop-data` | Lo anterior, más `docker compose down -v` y el borrado inmediato de `.phoenix/`, incluidos datos, datasets, cola y sesiones. La skill pide confirmación a la persona antes de lanzarlo. |

Opciones: `--root RUTA` elige la raíz del proyecto y `--skip-docker` omite las llamadas a Docker; con `apply`, escribe ficheros pero no arranca contenedores. `--drop-data` solo vale con `reset`. Tras `apply` o `reset`, recarga la herramienta para que lea los hooks o el plugin. Si el manifiesto declara `executables` y APM tiene el gate activo, aprueba los artefactos con `apm approve venturars/delivery-workflow` o `apm approve --pending`.

### El contenedor y el estado local

El compose fija `docker.io/arizephoenix/phoenix:version-23.0.0` con su digest, un solo servicio y el puerto `127.0.0.1:6006:6006`. El puerto gRPC (4317) no se publica. La imagen no trae shell ni `curl`, así que no hay healthcheck dentro del contenedor: `apply` y `detect` comprueban `GET /healthz` desde el equipo. En Linux la imagen corre como root y `reset --drop-data` puede fallar con el código 5 al borrar `.phoenix/data`; el script lo avisa.

Todo el estado vive en `.phoenix/`: el compose, `data/` (la base de Phoenix), la cola de envíos fallidos (`telemetry-queue/`), las sesiones de la correlación (`telemetry-sessions/`) y los datasets de `eval.mjs` (`datasets/`). `.phoenix/` lleva su propio `.gitignore` con `*`, para que los datos no entren en git. `reset --drop-data` borra la carpeta entera.

Los ficheros de hooks o sandbox editados a mano se conservan y la skill lo avisa. Lo mismo vale para el compose y para el plugin de OpenCode: `apply` guarda el hash previo de cada fichero que escribe y, si cambió fuera de la skill, lo deja como está y avisa en `warnings`.

**Plugin OpenCode en `apply`.** `apply` copia la plantilla del paquete a `.opencode/plugins/delivery-workflow-phoenix/index.ts` y guarda su hash. Con una edición manual previa, la conserva y avisa en `warnings` sin pisarla.

### Variables del `.env`

`apply` escribe solo `PHOENIX_COLLECTOR_ENDPOINT` en el `.env` del proyecto. Las cuatro variables quedan documentadas, comentadas y sin secretos, en `.env.example`:

| Clave | Uso |
| --- | --- |
| `PHOENIX_COLLECTOR_ENDPOINT` | Interruptor de envío y dirección base del colector, `http://127.0.0.1:6006` por defecto. Sin ella o vacía, los hooks y el plugin callan. |
| `PHOENIX_JUDGE_BASE_URL` | Punto de acceso compatible con OpenAI del juez de `eval.mjs`. Sin valor por defecto. |
| `PHOENIX_JUDGE_API_KEY` | Credencial opcional del proveedor del juez; se envía como `Bearer`. |
| `PHOENIX_JUDGE_MODEL` | Modelo del juez. Sin valor por defecto: configúralo junto a la base URL. |

Las variables del juez solo las usa `eval.mjs`; no afectan al envío de trazas. Para un Ollama local, pon `PHOENIX_JUDGE_BASE_URL=http://127.0.0.1:11434/v1` y el modelo que tengas descargado, o pasa `--ollama-host URL`, que usa `${URL}/v1`. El `.env` se queda en el equipo y no se sube al repositorio.

El proyecto de Phoenix es siempre `delivery-workflow`: cada envío lleva la cabecera `x-project-name`.

### Sandbox localhost

`apply` añade `localhost` y `127.0.0.1` a las listas de red del proyecto, sin activar el sandbox:

| Herramienta | Fichero | Clave |
| --- | --- | --- |
| Claude Code | `.claude/settings.json` | `sandbox.network.allowedDomains` |
| Cursor | `.cursor/sandbox.json` | `networkPolicy.allow` |
| Codex | `.codex/config.toml` | `[permissions.github-net.network.domains]` |

OpenCode no tiene una allowlist de sandbox de proyecto equivalente en este paquete: no se inventa un fichero para ella. En Codex, los hooks de proyecto solo corren cuando el proyecto es de confianza.

## Telemetría del ciclo

El orquestador pasa el encargo a cada subagente con cuatro líneas fijas: `Issue:`, `Huella:`, `Ronda:` y `Task:`. Con `<!-- Ronda N -->` y `<!-- Cierre -->` en la issue, el script común correlaciona la traza sin usar el nombre de la rama, que no sirve en simple mode.

**Una traza por sesión del orquestador.** Como una sesión lleva una sola issue, la traza es la de esa issue. El chat de un lote crea varias issues sin ejecutar su ciclo: su traza es la de ese chat, y cada issue tiene la de su worktree. `scripts/telemetry/correlation.mjs` calcula el `traceId` a partir de la sesión raíz: la del orquestador. Los eventos de un subagente que llegan con otra sesión (una sesión hija en opencode, una conversación hija en Cursor) se resuelven hacia ella con el mapa `.phoenix/telemetry-sessions/_roots.json`.

**Un span por subagente, con duración.** Cada subagente tiene un `spanId` estable, hijo del span de la sesión. Su arranque (`SubagentStart`) no se envía: guarda la hora. Su parada envía el span con esa hora de inicio y `duration_ms`. El resto de eventos del orquestador cuelgan del span de la sesión, y los de un subagente, del suyo. En OpenCode el plugin arma su propio árbol de spans y el script común solo unifica la traza (ver «Límite de jerarquía»).

**Atributos del span.** Cada evento se envía como un span OTLP en protobuf con estas claves, que Phoenix interpreta de forma nativa:

| Clave | Valor |
| --- | --- |
| `openinference.span.kind` | `AGENT` |
| `session.id` | sesión raíz del orquestador |
| `gen_ai.request.model` | modelo |
| `gen_ai.usage.input_tokens`, `gen_ai.usage.output_tokens` | tokens, solo si la herramienta los da |
| `input.value`, `output.value` | encargo y salida, enmascarados, solo si existen |
| `metadata.*` | `tool`, `issue`, `huella`, `round`, `task`, `subagent`, `package_version`, `harness_event` y `duration_ms`; los vacíos se omiten |

No se envía coste: Phoenix lo calcula solo a partir del modelo y los tokens. El nombre del span es `herramienta/evento` (o `herramienta/subagente`). El payload original del hook no se reenvía entero.

El emisor serializa la petición con un codificador protobuf propio, sin dependencias (`scripts/telemetry/protobuf.mjs`), y la envía por POST a `{PHOENIX_COLLECTOR_ENDPOINT}/v1/traces` con `Content-Type: application/x-protobuf`, la cabecera `x-project-name: delivery-workflow` y sin cabecera de autenticación.

**El encargo en Claude Code.** El hook `SubagentStart` trae solo `agent_id` y `agent_type`, sin el texto del encargo. Por eso el adaptador toma el encargo cuando el subagente para: en `SubagentStop` lee como mucho los primeros 64 KiB de `agent_transcript_path` y busca el bloque en el primer mensaje de usuario.

De ese mensaje solo guarda los valores con formato válido de `Issue:`, `Huella:`, `Ronda:` y `Task:`, enmascarados como el resto del span; el resto del mensaje no llega al span, a la cola ni al estado de sesión. Así el span `claude/SubagentStop` lleva `metadata.issue`, `huella`, `round`, `task` y `subagent`. Si la transcripción falta, no se puede leer o su primer mensaje de usuario no trae el bloque, el span lleva las claves del estado de sesión, si las hay, y el hook termina con código 0.

El `PostToolUse` del tool `Agent` toma el bloque de `tool_input.prompt`; su `input.value` guarda la entrada del tool, enmascarada. Si un evento trae el bloque, sus cuatro claves salen solo de él. Las cuatro claves del estado de sesión las sustituye un `UserPromptSubmit` con el bloque; un hook sin bloque las deja como estaban, y lo leído de la transcripción no se guarda en el estado.

**El encargo en OpenCode V2.** El plugin lee el bloque fijo `Issue:` / `Huella:` / `Ronda:` / `Task:` del texto del inbox (`item.payload.text` en V2, `item.text` en versiones anteriores) y del `input.prompt` del tool `subagent`. El encargo del prompt de `subagent` no se queda en la sesión que llama: queda pendiente y lo recibe la siguiente hija creada con ese `parentID`. El encargo del inbox sí se guarda en la sesión. Lo heredan la sesión hija y las continuaciones que llegan solo con `sessionID`, sin necesidad de reenviar el bloque. Así cada span, incluidos los de los subagentes, lleva issue, huella, ronda o cierre y task en `metadata`; las sesiones hijas comparten el `traceId` de la raíz. `session.usage.updated` y `session.usage.recorded` no envían tokens ni coste como campos de telemetría: solo guardan el acumulado en `metadata.cumulativeUsage`.

El módulo común `scripts/telemetry/send.mjs` enmascara antes de enviar: sustituye por `[REDACTED]` los patrones de tokens conocidos (GitHub, GitLab, OpenAI y cabeceras `Bearer`) y los valores del `.env` de ocho o más caracteres. Si Phoenix no responde, guarda el evento en `.phoenix/telemetry-queue/`; el siguiente envío vacía la cola y sigue. El script sale siempre con código 0: un fallo de red no bloquea al agente.

El enmascarado cubre solo esos tokens y los valores del `.env`. `input.value` y `output.value` llevan el texto del encargo y de la salida, que puede contener datos personales. Fuera de esos tokens y valores, ese texto se guarda en el almacén local de Phoenix sin otro filtro. El borrador de `/report-feedback` no incluye la entrada ni la salida de los spans y pasa por el mismo enmascarado.

### Límites por herramienta

La matriz `assets/telemetry-capability-matrix.json` y el diseño `assets/adapter-design.json` fijan lo que cada herramienta puede observar. No se inventa paridad entre ellas.

| Herramienta | Registro | Subagentes, modelo y tokens | Límite |
| --- | --- | --- | --- |
| Claude Code | Hooks en `.claude/settings.json`, con async en los eventos de telemetría. | `agent_type` / `agent_id` identifican el subagente. El encargo sale de `agent_transcript_path` en `SubagentStop` y de `tool_input.prompt` en `PostToolUse` del tool `Agent`. Modelo desde `SessionStart`, cambios de modelo o `PostToolUse` del tool `Agent`. Tokens desde `PostToolUse` cuando el subagente terminó en primer plano; si el hook no trae usage, el adaptador suma mensajes `assistant` nuevos en `transcript_path` / `agent_transcript_path` (lectura incremental en `.phoenix/transcript-offsets/`). | `SubagentStart` no trae el texto del encargo. `SubagentStop` no trae usage en el payload del hook. Claude no reenvía variables `OTEL_*` a los hooks. |
| Cursor | Hooks en `.cursor/hooks.json` (versión 1). | `subagent_id` / `subagent_type` y el texto `task`; el modelo viene en el esquema común y la duración, del span. | Sus hooks no dan tokens: Cursor envía modelo y duración, sin tokens ni coste (Phoenix calcula el coste solo con modelo y tokens). Sin async nativo: el script encola y sale rápido. Los tipos de subagente no son los nombres `.agent.md` del paquete. |
| Codex | Hooks en `.codex/hooks.json`; requiere confiar el proyecto. | `agent_type` / `agent_id`; modelo y `token_usage` desde `PostModelRequest`, agregados al span activo. | `SubagentStop` no trae token_usage y `Stop` espera JSON válido en stdout. Codex ignora `otel` en la configuración de proyecto: no es camino de envío. |
| OpenCode | Plugin TypeScript en `.opencode/plugins/delivery-workflow-phoenix/`, con eventos de sesión. | Ver la lista de abajo. | Ver la lista de abajo. |

En OpenCode:

- **Registro.** Plugin TypeScript en `.opencode/plugins/delivery-workflow-phoenix/`, con eventos de sesión. El plugin usa la API V2 `Plugin.define`.
- **Subagentes, modelo y tokens.** Los subagentes son sesiones hijas (`parentID`) con nombre en `agent`. El modelo y los tokens por paso salen solo de `session.step.ended`.
- **Encargo.** Se lee del inbox (`item.payload.text`) y del `input.prompt` del tool `subagent`, y se hereda en hijas y continuaciones.
- **Uso acumulado.** `session.usage.updated` y `session.usage.recorded` traen el uso acumulado de la sesión; solo se guarda como `metadata.cumulativeUsage`, para no contar dos veces el mismo consumo.
- **Límite de eventos.** No hay eventos `SubagentStart`/`Stop` ni allowlist de sandbox de proyecto.
- **Límite de jerarquía.** Ninguna sesión emite span propio: `session.created` solo sirve para correlacionar. El span de ejecución de cada subagente (`session.execution.*`) toma como padre el span de la sesión madre, que Phoenix no recibe, y lo mismo ocurre con los eventos que cuelgan directamente de una sesión. Por eso los subagentes salen como raíces dentro de la traza de la sesión, no colgando de ella. Se encuentran por su `trace_id`, que comparten con la sesión raíz, o filtrando por los metadatos del ciclo: issue, ronda, task y subagente.
- **Envío.** Lanza `node send.mjs` con `spawn(process.env.NODE ?? "node", [script], …)`, no `process.execPath`, que en OpenCode Desktop/Electron es `opencode-cli`, no Node. `cwd` es la raíz del proyecto, `env` es `process.env`, y el evento va como JSON por stdin.
- **Errores.** No traga errores: registra un diagnóstico sin secretos por stderr (`child.on("error", …)`, `stderr`, `close`, `exit`), sin imprimir claves ni payload. No rompe el agente; un fallo de envío encola en `.phoenix/telemetry-queue/`.

### Verificar en OpenCode Desktop

En OpenCode Desktop, tras `setup-phoenix apply --tool opencode`, `/reload` y `OPENCODE_LOG_LEVEL=DEBUG`, haz una acción nueva y comprueba:

1. `setup-phoenix detect --tool opencode` muestra `hooks.opencode.registered`, `loaded`, `subscribe`, `testSend` (y `sent` si `PHOENIX_COLLECTOR_ENDPOINT` está definida y Phoenix responde); no aparecen secretos.
2. No se ven errores silenciados del plugin; los diagnósticos sin secretos van a stderr con prefijo `[delivery-workflow.phoenix]`.
3. `.phoenix/telemetry-queue/` no queda con ficheros de fallo (o está vacía); se vacía en el siguiente envío.
4. En `http://127.0.0.1:6006`, el proyecto `delivery-workflow` muestra la traza nueva con los spans de la sesión y de los subagentes; los subagentes salen como raíces dentro de esa traza (ver «Límite de jerarquía»).
5. `setup-phoenix apply --tool opencode` no pisa un arreglo local del plugin; `.opencode/` y `.agents/` están ignorados por git.

## Feedback desde las trazas

`/report-feedback` lee los spans del Phoenix local y abre un borrador hacia `venturars/delivery-workflow`:

```bash
node "<carpeta de la skill>/scripts/report-feedback.mjs" draft --expected TEXTO --happened TEXTO [--trace-id ID] [--no-open]
node "<carpeta de la skill>/scripts/report-feedback.mjs" ensure-label
```

`draft` lee `GET /v1/projects/delivery-workflow/spans` (con el filtro `trace_id` cuando se indica `--trace-id`) y falla con un mensaje claro, sin inventar el borrador, si falta `PHOENIX_COLLECTOR_ENDPOINT`, Phoenix no responde o la traza no existe. Toma la traza indicada o la más reciente y rellena qué se esperaba, qué pasó, subagente, ronda, versión del paquete, herramienta, modelo, issue, task, huella e id de traza. El borrador no incluye la entrada ni la salida de los spans ni la transcripción del chat, y enmascara secretos y valores del `.env`.

Después busca issues abiertas con la etiqueta `feedback` en `venturars/delivery-workflow` con `gh`, lista las parecidas por solapamiento de versión, subagente, herramienta, task, modelo y síntoma, y ofrece reutilizar o comentar una antes de abrir otra. Abre `https://github.com/venturars/delivery-workflow/issues/new` con `title`, `body` y `labels=feedback` en el navegador, salvo `--no-open`. Si la URL supera ~8 KB, acorta el cuerpo y avisa para completar el formulario. La skill no crea la issue por API con el token del consumidor: la publicación la decide la persona en el navegador.

En este repositorio, la plantilla está en `.github/ISSUE_TEMPLATE/feedback.yml` y `ensure-label` crea la etiqueta `feedback` en el destino si falta.

## Evaluación

`scripts/eval.mjs` trabaja con datasets en `.phoenix/datasets/` y los sincroniza con Phoenix. No lanza el ciclo completo:

```bash
node "<carpeta de la skill>/scripts/eval.mjs" upsert-dataset --name NOMBRE [--description TEXTO]
node "<carpeta de la skill>/scripts/eval.mjs" add-item --name NOMBRE --input TEXTO --expected TEXTO [--actual TEXTO]
node "<carpeta de la skill>/scripts/eval.mjs" add-item --name NOMBRE --trace-id ID
node "<carpeta de la skill>/scripts/eval.mjs" run --name NOMBRE [--experiment NOMBRE] [--judge-base-url URL] [--judge-api-key CLAVE] [--model NOMBRE]
```

Los ítems se escriben a mano o se toman de una traza real con `--trace-id`, que exige `PHOENIX_COLLECTOR_ENDPOINT` y usa el mismo lector de spans que `/report-feedback`. Salvo `--no-phoenix-sync`, el dataset y sus ítems se guardan en Phoenix; los textos se enmascaran antes de enviarlos.

`run` exige un juez configurado: `PHOENIX_JUDGE_BASE_URL` y `PHOENIX_JUDGE_MODEL` en el `.env`, o `--judge-base-url` y `--model`. `PHOENIX_JUDGE_API_KEY` es opcional y se envía como `Bearer`. No hay proveedor ni modelo por defecto: sin juez, `run` sale con código 2 y nombra la variable que falta, antes de puntuar. La llamada es compatible con OpenAI (`POST {base}/chat/completions`); `--ollama-host URL` es un alias explícito que usa `${URL}/v1` para un Ollama local. El juez devuelve un `score` entre 0 y 1 y un motivo breve, enmascarados.

El experimento se guarda en `.phoenix/datasets/experiments/` con la media de puntuaciones. Con Phoenix arriba, se registra además como experimento de Phoenix, y cada puntuación del juez se guarda como evaluación de la ejecución y, si el caso viene de una traza, como anotación de su span. Si Phoenix no responde o rechaza la petición, el resultado queda en local y la salida dice por qué.

## Retención y compliance

La política de retención documentada para las trazas locales es de **30 días**. El paquete no purga solo ni la aplica por API: `reset --drop-data` es la orden que borra los datos de inmediato y la persona responsable decide cuándo lanzarla. Quien quiera una purga automática puede fijar a mano `PHOENIX_DEFAULT_RETENTION_POLICY_DAYS` en el compose; el paquete no lo hace ni lo garantiza.

`/setup-compliance` detecta este registro con la señal `traceMonitoring`, sin activarlo, y cita este documento como fuente en la DPIA y en la ficha del sistema: ver [COMPLIANCE.md](COMPLIANCE.md#registro-local-de-trazas).
