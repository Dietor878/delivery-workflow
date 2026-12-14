# Monitoreo local con Langfuse

`/setup-langfuse` activa de forma opcional un Langfuse privado en el equipo para ver las trazas del ciclo de agentes. Sin lanzarlo, el paquete no cambia: no hay contenedores, ni hooks de telemetría, ni variables `LANGFUSE_*` obligatorias.

El monitoreo se queda en la máquina. Langfuse corre en Docker bajo `.langfuse/`, publica los puertos solo en `127.0.0.1`, y `TELEMETRY_ENABLED=false` apaga la telemetría anónima del producto Langfuse. No hay Langfuse Cloud ni prompt management remoto. Activar el monitoreo implica Docker; no hay camino de feedback hacia el paquete sin Langfuse local.

## Cuándo usarlo

**Actívalo cuando** vayas a depurar una ronda del ciclo que falló o se comporta raro, cuando quieras comparar modelos por latencia y tokens, cuando cambies prompts o la rúbrica y quieras medirlos con `eval.mjs`, cuando necesites un borrador de feedback con evidencia enmascarada para este repositorio, o cuando quieras disponer del registro local de trazas que citan los documentos de compliance.

## Activar, comprobar y desactivar

La skill habla con la persona; el script no pregunta y escribe JSON por stdout con claves en inglés. Los comandos se lanzan desde la raíz del proyecto con la carpeta instalada de la skill: `.agents/skills/setup-langfuse/` en opencode, Cursor y Codex, o `.claude/skills/setup-langfuse/` en Claude Code.

Para arrancarlo y pararlo directamente, además de `apply` y `reset`:

```bash
docker compose -f .langfuse/docker-compose.yml up -d
docker compose -f .langfuse/docker-compose.yml down
```

Con `LANGFUSE_HOST` vacío en el `.env` del proyecto los hooks dejan de enviar sin borrar nada. La web está en `http://127.0.0.1:3000`; el usuario inicial se crea con `LANGFUSE_INIT_USER_EMAIL` y `LANGFUSE_INIT_USER_PASSWORD` en `.langfuse/.env`, que no son las claves API del `.env` del proyecto.

```bash
node "<carpeta de la skill>/scripts/setup-langfuse.mjs" detect --tool claude
node "<carpeta de la skill>/scripts/setup-langfuse.mjs" apply --tool claude
node "<carpeta de la skill>/scripts/setup-langfuse.mjs" reset
node "<carpeta de la skill>/scripts/setup-langfuse.mjs" reset --drop-data
```

`--tool` es obligatorio en `detect` y `apply`: `opencode`, `claude`, `cursor` o `codex`, la misma herramienta que en `apm install --target`. `apply` registra solo el adaptador de esa herramienta y quita los de las otras que la skill registró antes. Si trabajas con dos herramientas en el mismo proyecto, la telemetría va con la última a la que aplicaste. Cursor importa los hooks de `.claude/`: con un único adaptador, y con el de Claude callado dentro de Cursor, los eventos ya no salen dos veces.

| Orden | Qué hace |
| --- | --- |
| `detect` | Lee sin escribir: Docker, contenedores, hooks o plugin, allowlist de sandbox, presencia de `LANGFUSE_*` sin valores, carpeta `.langfuse/` y retención de 30 días. En OpenCode, `hooks.opencode` no se limita a `existsSync(index.ts)`: comprueba que el plugin carga, que `ctx.event.subscribe` existe y que un envío de prueba real por `node send.mjs` funciona (`registered`, `loaded`, `subscribe`, `testSend`, `sent`, `script`, `reasons`, sin secretos). |
| `apply` | Comprueba Docker antes de escribir; si falta, para sin dejar el monitoreo a medias. Copia el compose a `.langfuse/`, genera secretos, escribe las claves en `.env`, documenta las claves en `.env.example`, registra los adaptadores y arranca los contenedores. |
| `reset` | Quita hooks y plugin, revierte la allowlist de sandbox y retira las claves `LANGFUSE_*` del `.env`. Conserva los datos y el compose. Con `--tool`, solo quita el adaptador y el sandbox de esa herramienta. |
| `reset --drop-data` | Lo anterior, más `docker compose down -v` y el borrado inmediato de `.langfuse/`, incluidos datos, datasets y cola. La skill pide confirmación a la persona antes de lanzarlo. |

Opciones: `--root RUTA` elige la raíz del proyecto y `--skip-docker` omite las llamadas a Docker; con `apply`, escribe ficheros pero no arranca contenedores. `--drop-data` solo vale con `reset`. Tras `apply` o `reset`, recarga la herramienta para que lea los hooks o el plugin. Si el manifiesto declara `executables` y APM tiene el gate activo, aprueba los artefactos con `apm approve venturars/delivery-workflow` o `apm approve --pending`.

Langfuse v4 requiere ClickHouse 25.12 como mínimo ([documentación oficial](https://langfuse.com/self-hosting/deployment/infrastructure/clickhouse)). La plantilla fija `docker.io/clickhouse/clickhouse-server:25.12.11.4`, junto con Langfuse v4 (`4.90.0`, web y worker con el mismo tag), Postgres (`17.12`) y Redis (`7.4.12`).

Al re-aplicar sobre un Compose existente, `apply` sustituye únicamente la referencia exacta `docker.io/clickhouse/clickhouse-server:24.8.14.39` dentro del servicio ClickHouse; conserva el resto del Compose, las imágenes distintas, las claves locales y los volúmenes.

La comprobación de runtime se hizo con un stack nuevo y no valida la migración de datos almacenados con ClickHouse 24.8.

La imagen de MinIO es `cgr.dev/chainguard/minio` sin etiqueta semver pública, como en el compose de Langfuse. Los puertos publicados van solo en `127.0.0.1`: 3000 (web), 3030 (worker), 8123 y 9000 (ClickHouse), 9090 y 9091 (MinIO), 6379 (Redis) y 5432 (Postgres). `.langfuse/` lleva su propio `.gitignore` con `*`, para que secretos y datos no entren en git.

Los ficheros de hooks o sandbox editados a mano se conservan y la skill lo avisa.

**Plugin OpenCode en `apply`.** `apply` copia la plantilla corregida a `.opencode/plugins/delivery-workflow-langfuse/index.ts`, guarda su hash previo y, si el fichero se editó a mano, lo conserva y avisa en `warnings` sin pisarlo. Re-aplicar `setup-langfuse apply` **no regenera el plugin roto** ni borra el arreglo: escribe la plantilla corregida del paquete y, con edición manual previa, la conserva.

### Variables del `.env`

`apply` escribe estas claves en el `.env` del proyecto y las deja comentadas en `.env.example`, sin secretos:

| Clave | Uso |
| --- | --- |
| `LANGFUSE_HOST` | Interruptor de envío y dirección del Langfuse local, `http://127.0.0.1:3000` por defecto. Sin ella o vacía, los hooks no envían trazas. |
| `LANGFUSE_PUBLIC_KEY` | Clave pública del proyecto Langfuse local. |
| `LANGFUSE_SECRET_KEY` | Clave secreta del proyecto Langfuse local. |
| `LANGFUSE_JUDGE_BASE_URL` | Punto de acceso compatible con OpenAI del juez de `eval.mjs`. Sin valor por defecto. |
| `LANGFUSE_JUDGE_API_KEY` | Credencial opcional del proveedor del juez; se envía como `Bearer`. |
| `LANGFUSE_JUDGE_MODEL` | Modelo del juez. Sin valor por defecto: configúralo junto a la base URL. |

`apply` no añade valores para el juez si no existen: deja las tres claves documentadas y vacías en `.env.example`. Para usar un Ollama local de forma explícita, pon `LANGFUSE_JUDGE_BASE_URL=http://127.0.0.1:11434/v1` y el modelo que tengas descargado; o pasa `--ollama-host URL`, que usa `${URL}/v1`. El `.env` se queda en el equipo y no se sube al repositorio. `apply` reutiliza las claves que ya existan en lugar de sobrescribirlas.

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

**Una traza por sesión del orquestador.** Como una sesión lleva una sola issue, la traza es la de esa issue. El chat de un lote crea varias issues sin ejecutar su ciclo: su traza es la de ese chat, y cada issue tiene la de su worktree. `scripts/telemetry/correlation.mjs` calcula el `traceId` a partir de la sesión raíz: la del orquestador. Los eventos de un subagente que llegan con otra sesión (una sesión hija en opencode, una conversación hija en Cursor) se resuelven hacia ella con el mapa `.langfuse/telemetry-sessions/_roots.json`. Antes, cada evento abría una traza nueva con un id aleatorio.

**Un span por subagente, con duración.** Cada subagente tiene un `spanId` estable, hijo del span de la sesión. Su arranque (`SubagentStart`) no se envía: guarda la hora. Su parada envía el span con esa hora de inicio y `duration_ms`. El resto de eventos del orquestador cuelgan del span de la sesión, y los de un subagente, del suyo.

Cada traza o span incluye versión del paquete, herramienta, issue, ronda o cierre, task, subagente, modelo y tokens de entrada y salida cuando la herramienta los aporta. No se exigen costes en euros. El envío usa OTLP/HTTP contra `LANGFUSE_HOST/api/public/otel`; el payload original del hook no se reenvía entero.

**El encargo en OpenCode V2.** El plugin lee el bloque fijo `Issue:` / `Huella:` / `Ronda:` / `Task:` del texto del inbox (`item.payload.text` en V2, `item.text` en versiones anteriores) y del `input.prompt` del tool `subagent`. El encargo del prompt de `subagent` no se queda en la sesión que llama: queda pendiente y lo recibe la siguiente hija creada con ese `parentID`, sin que la sesión que llama lo adopte. El encargo del inbox sí se guarda en la sesión. Lo heredan la sesión hija y las continuaciones que llegan solo con `sessionID`, sin necesidad de reenviar el bloque. Así cada observación de la traza, incluidos los spans de los subagentes, lleva issue, huella, ronda o cierre y task en `metadata`; las sesiones hijas comparten el `traceId` de la raíz, así que sigue habiendo una traza por sesión del orquestador. `session.usage.updated` y `session.usage.recorded` siguen sin enviar tokens ni coste como campos de telemetría: solo guardan el acumulado en `metadata.cumulativeUsage`.

El módulo común `scripts/telemetry/send.mjs` enmascara antes de enviar: sustituye por `[REDACTED]` los patrones de tokens conocidos (GitHub, GitLab, Langfuse, OpenAI y cabeceras `Bearer`) y los valores del `.env` de ocho o más caracteres. Si Langfuse no responde, guarda el evento en `.langfuse/telemetry-queue/`; el siguiente envío vacía la cola y sigue. El script sale siempre con código 0: un fallo de red no bloquea al agente.

### Límites por herramienta

La matriz `assets/telemetry-capability-matrix.json` y el diseño `assets/adapter-design.json` fijan lo que cada herramienta puede observar. No se inventa paridad entre ellas.

| Herramienta | Registro | Subagentes, modelo y tokens | Límite |
| --- | --- | --- | --- |
| Claude Code | Hooks en `.claude/settings.json`, con async en los eventos de telemetría. | `agent_type` / `agent_id` identifican el subagente. Modelo desde `SessionStart`, cambios de modelo o `PostToolUse` del tool `Agent`. Tokens desde `PostToolUse` cuando el subagente terminó en primer plano; si el hook no trae usage, el adaptador suma mensajes `assistant` nuevos en `transcript_path` / `agent_transcript_path` (lectura incremental en `.langfuse/transcript-offsets/`). | `SubagentStop` no trae usage en el payload del hook. Claude no reenvía variables `OTEL_*` a los hooks. |
| Cursor | Hooks en `.cursor/hooks.json` (versión 1). | `subagent_id` / `subagent_type` y el texto `task`; el modelo viene en el esquema común. | Sin async nativo: el script encola y sale rápido. Los tokens de generación no están en el esquema oficial de hooks y se envían como nulos u omitidos. Los tipos de subagente no son los nombres `.agent.md` del paquete. |
| Codex | Hooks en `.codex/hooks.json`; requiere confiar el proyecto. | `agent_type` / `agent_id`; modelo y `token_usage` desde `PostModelRequest`, agregados al span activo. | `SubagentStop` no trae token_usage y `Stop` espera JSON válido en stdout. Codex ignora `otel` en la configuración de proyecto: no es camino de envío. |
| OpenCode | Plugin TypeScript en `.opencode/plugins/delivery-workflow-langfuse/`, con eventos de sesión. | Ver la lista de abajo. | Ver la lista de abajo. |

En OpenCode:

- **Registro.** Plugin TypeScript en `.opencode/plugins/delivery-workflow-langfuse/`, con eventos de sesión. El plugin usa la API V2 `Plugin.define`.
- **Subagentes, modelo y tokens.** Los subagentes son sesiones hijas (`parentID`) con nombre en `agent`. El modelo y los tokens por paso salen solo de `session.step.ended`.
- **Encargo.** Se lee del inbox (`item.payload.text`) y del `input.prompt` del tool `subagent`, y se hereda en hijas y continuaciones.
- **Uso acumulado.** `session.usage.updated` y `session.usage.recorded` traen el uso acumulado de la sesión. No envían tokens ni coste como campos de telemetría: solo lo guardan como `metadata.cumulativeUsage`, para no cobrar dos veces el mismo consumo.
- **Límite de eventos.** No hay eventos `SubagentStart`/`Stop` ni allowlist de sandbox de proyecto.
- **Envío.** Lanza `node send.mjs` con `spawn(process.env.NODE ?? "node", [script], …)`, **no `process.execPath`**, que en OpenCode Desktop/Electron es `opencode-cli`, no Node. `cwd` es la raíz del proyecto, `env` es `process.env`, y el evento va como JSON por stdin.
- **Errores.** No traga errores: registra diagnóstico no-secret por stderr (`child.on("error", …)`, `stderr`, `close`, `exit`), sin imprimir claves ni payload. No rompe el agente; un fallo de envío encola en `.langfuse/telemetry-queue/`.

### Verificar en OpenCode Desktop

En OpenCode Desktop (p. ej. V2.4.3), tras `setup-langfuse apply --tool opencode`, `/reload` y `OPENCODE_LOG_LEVEL=DEBUG`, haz una acción nueva y comprueba:

1. `setup-langfuse detect --tool opencode` muestra `hooks.opencode.registered`, `loaded`, `subscribe`, `testSend` (y `sent` si hay `LANGFUSE_*` y Langfuse responde); no aparecen secretos.
2. No se ven errores silenciados del plugin; los diagnósticos no-secret van a stderr con prefijo `[delivery-workflow.langfuse]`.
3. `.langfuse/telemetry-queue/` no queda con ficheros de fallo (o está vacía); se vacía en el siguiente envío.
4. En Langfuse, el panel muestra la traza nueva. En Langfuse v4 `events_only`, **`GET /api/public/traces` no es indicador**; revisa `events_core` / `events_full` (o el panel), no `/api/public/traces`.
5. `setup-langfuse apply --tool opencode` no regenera el plugin roto ni borra un arreglo local; `.opencode/` y `.agents/` están ignorados por git, pero el paquete instalado por APM sí lleva la plantilla corregida.

## Feedback desde las trazas

`/report-feedback` lee el Langfuse local y abre un borrador hacia `venturars/delivery-workflow`:

```bash
node "<carpeta de la skill>/scripts/report-feedback.mjs" draft --expected TEXTO --happened TEXTO [--trace-id ID] [--no-open]
node "<carpeta de la skill>/scripts/report-feedback.mjs" ensure-label
```

`draft` comprueba primero que Langfuse responde; si no, falla con mensaje claro y no inventa el borrador. Toma la traza indicada por `--trace-id` o la más reciente del listado (`--limit`, 20 por defecto) y rellena qué se esperaba, qué pasó, subagente, ronda, versión del paquete, herramienta, modelo, issue, task, huella e id de traza. No incluye la transcripción completa del chat y enmascara secretos e valores del `.env`.

Después busca issues abiertas con la etiqueta `feedback` en `venturars/delivery-workflow` con `gh`, lista las parecidas por solapamiento de versión, subagente, herramienta, task, modelo y síntoma, y ofrece reutilizar o comentar una antes de abrir otra. Abre `https://github.com/venturars/delivery-workflow/issues/new` con `title`, `body` y `labels=feedback` en el navegador, salvo `--no-open`. Si la URL supera ~8 KB, acorta el cuerpo y avisa para completar el formulario. La skill no crea la issue por API con el token del consumidor: la publicación la decide la persona en el navegador.

En este repositorio, la plantilla está en `.github/ISSUE_TEMPLATE/feedback.yml` y `ensure-label` crea la etiqueta `feedback` en el destino si falta.

## Evaluación local

`scripts/eval.mjs` trabaja con datasets en `.langfuse/datasets/` y no lanza el ciclo completo:

```bash
node "<carpeta de la skill>/scripts/eval.mjs" upsert-dataset --name NOMBRE [--description TEXTO]
node "<carpeta de la skill>/scripts/eval.mjs" add-item --name NOMBRE --input TEXTO --expected TEXTO [--actual TEXTO]
node "<carpeta de la skill>/scripts/eval.mjs" add-item --name NOMBRE --trace-id ID
node "<carpeta de la skill>/scripts/eval.mjs" run --name NOMBRE [--experiment NOMBRE] [--judge-base-url URL] [--judge-api-key CLAVE] [--model NOMBRE]
```

Los ítems se escriben a mano o se toman de una traza real con `--trace-id`, que exige `LANGFUSE_HOST`. Salvo `--no-langfuse-sync`, el dataset y sus ítems se sincronizan con el Langfuse local por su API pública; los textos se enmascaran antes de enviarlos.

`run` exige un juez configurado: `LANGFUSE_JUDGE_BASE_URL` y `LANGFUSE_JUDGE_MODEL` en el `.env`, o `--judge-base-url` y `--model`. `LANGFUSE_JUDGE_API_KEY` es opcional y se envía como `Bearer`. No hay proveedor ni modelo por defecto: si falta alguno, falla con un mensaje claro antes de puntuar. La llamada es compatible con OpenAI (`POST {base}/chat/completions`); `--ollama-host URL` es un alias explícito que usa `${URL}/v1` si se quiere un Ollama local. El juez devuelve un `score` entre 0 y 1 y un motivo breve, enmascarados. El experimento se guarda en `.langfuse/datasets/experiments/` con la media de puntuaciones; salvo `--no-langfuse-scores`, se publican en Langfuse los spans OTLP del experimento y un score por ítem en `/api/public/scores`.

## Retención y compliance

La política de retención documentada para las trazas locales es de **30 días**. El paquete no ejecuta una purga automática: `reset --drop-data` es la orden que borra los datos de inmediato y la persona responsable decide cuándo lanzarla.

`/setup-compliance` detecta este registro con la señal `traceMonitoring`, sin activarlo, y cita este documento como fuente en la DPIA y en la ficha del sistema: ver [COMPLIANCE.md](COMPLIANCE.md#registro-local-de-trazas).
