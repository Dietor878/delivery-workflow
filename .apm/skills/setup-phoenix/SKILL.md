---
name: setup-phoenix
description: "Activa el monitoreo local con Phoenix (un contenedor Docker en 127.0.0.1 y `PHOENIX_COLLECTOR_ENDPOINT` en `.env`), opcional y con `--tool`. Úsala cuando la persona quiera trazas privadas del ciclo; sin ella, `apm install` no añade nada."
---

### Herramienta: SETUP_PHOENIX

- **Descripción**: Úsala para dejar Phoenix privado en el equipo como canal de monitoreo del paquete. Hace esto:
  - Comprueba Docker y el estado del contenedor, los hooks, el sandbox y las variables (sin revelar valores).
  - Con `apply`, deja Phoenix bajo `.phoenix/` (un solo servicio, imagen con versión fija, puerto 6006 solo en `127.0.0.1`, sin autenticación y sin analítica del producto), escribe `PHOENIX_COLLECTOR_ENDPOINT` en el `.env`, documenta las variables en `.env.example`, permite `localhost` y `127.0.0.1` en el sandbox del proyecto y registra hooks o plugin según `assets/adapter-design.json` (script común en `scripts/telemetry/send.mjs` y adaptadores).
  - Con `reset`, desactiva hooks y plugin, revierte el sandbox y quita la variable del `.env`; conserva `.phoenix/` y sus datos. Con `--drop-data`, baja el contenedor con sus volúmenes y borra `.phoenix/` de inmediato.
  - **Retención:** las trazas locales se documentan con política de **30 días**. El paquete no purga solo. `reset --drop-data` las borra de inmediato (pide confirmación a la persona antes).

  Sin lanzar esta skill, el paquete no cambia de comportamiento. Activar el monitoreo implica Docker. La matriz de capacidades por herramienta está en `assets/telemetry-capability-matrix.json`.
- **Comando de Terminal**: `node "<carpeta de esta skill>/scripts/setup-phoenix.mjs" ORDEN --tool HERRAMIENTA [OPCIONES]`, desde la raíz del repositorio.

La carpeta de esta skill es la que contiene este `SKILL.md`. Rutas por herramienta: `delivery-workflow/references/tool-paths.md`. Requiere Node 24+ y Docker para `apply` (salvo pruebas con `--skip-docker`).

#### Especificación de Argumentos

1. **Orden** _(Obligatorio)_:
   - `detect`: no escribe nada. Devuelve el estado de Docker, contenedor (con `GET /healthz`), hooks y plugin, sandbox, si existen variables `PHOENIX_*` (sin valores) y si existe `.phoenix/`. En OpenCode, `hooks.opencode` verifica que el plugin carga, que `ctx.event.subscribe` existe y que un envío de prueba real funciona, no solo que `index.ts` existe.
   - `apply`: comprueba Docker antes de escribir; si falta, para sin dejar el monitoreo a medias. Escribe `.phoenix/` (compose, `.gitignore` con `*`, `data/`), arranca el contenedor, escribe `PHOENIX_COLLECTOR_ENDPOINT` en el `.env`, documenta en `.env.example`, actualiza el sandbox de la herramienta y registra solo su adaptador. Quita los adaptadores de otras herramientas que esta skill registró antes: Cursor importa los hooks de `.claude/` y duplicaría los eventos. Si el contenedor no arranca, no deja hooks ni variable.
   - `reset`: desactiva hooks y plugin y revierte lo que `apply` escribió en sandbox y `.env`. Con `--tool`, solo el adaptador y el sandbox de esa herramienta. Conserva `.phoenix/` y sus datos. Con `--drop-data`, baja el contenedor con sus volúmenes y borra `.phoenix/` de inmediato, con datos, cola y sesiones (la skill pide confirmación a la persona antes).
2. **`--tool`** _(Obligatorio en `detect` y `apply`)_: `opencode`, `claude`, `cursor` o `codex`, la misma que en `apm install --target`. Sin él, el script para con código 2. Si la persona no la dijo, pregúntala.
3. **`--drop-data`** _(Opcional, solo con `reset`)_.
4. **`--root RUTA`** _(Opcional)_: raíz del proyecto; por defecto la del repositorio git.
5. **`--skip-docker`** _(Opcional)_: no llama a Docker (solo para pruebas o cuando ya gestionas el compose a mano). Con `apply` escribe ficheros pero no arranca el contenedor.

#### Variables

| Clave | Dónde | Notas |
| --- | --- | --- |
| `PHOENIX_COLLECTOR_ENDPOINT` | `.env` | Interruptor de envío y dirección base del colector. Sin ella (o vacía), los hooks y el plugin no envían. Valor por defecto: `http://127.0.0.1:6006`. |
| `PHOENIX_JUDGE_BASE_URL` | `.env` | Punto de acceso compatible con OpenAI del juez. Sin valor por defecto: la persona elige el proveedor. |
| `PHOENIX_JUDGE_API_KEY` | `.env` | Credencial opcional del proveedor del juez; se envía como `Bearer`. |
| `PHOENIX_JUDGE_MODEL` | `.env` | Modelo del juez. Sin valor por defecto: hay que configurarlo. |

`apply` escribe solo la primera variable. Las cuatro quedan documentadas, comentadas, en `.env.example`. Las del juez solo se usan con `eval.mjs`; no afectan al envío de trazas. El proyecto de Phoenix es siempre `delivery-workflow`.

#### Reglas de Invocación Críticas

- **Tú hablas, el script no**: El script nunca pregunta. Las preguntas y la confirmación de `--drop-data` las haces tú.
- **Flujo**:
  1. Lanza `detect`. Si falta Docker u otro requisito, enseña el detalle y para.
  2. Muestra el estado (sin valores) y pregunta si aplica el monitoreo.
  3. Lanza `apply`. Avisa del consumo de Docker, de la retención de **30 días**, de que Phoenix no pide usuario ni contraseña y de que solo escucha en `127.0.0.1`.
  4. Recuerda recargar la herramienta. Si el `apm.yml` del proyecto (o del paquete) declara `executables` y APM tiene el gate activo, pide `apm approve venturars/delivery-workflow` (o `apm approve --pending`) para los hooks ejecutables.
- **Trazas:** una traza por sesión del orquestador: el `traceId` sale de la sesión raíz (`scripts/telemetry/correlation.mjs`), y los subagentes, que en opencode y Cursor llegan con otra sesión, se resuelven hacia ella. Cada subagente es un span hijo con `spanId` estable; su parada lleva la hora de arranque y `duration_ms`.
- **Telemetría:** el módulo `scripts/telemetry/send.mjs` enmascara secretos, envía un span OTLP en protobuf a `{PHOENIX_COLLECTOR_ENDPOINT}/v1/traces`, encola bajo `.phoenix/telemetry-queue/` si el envío falla y siempre sale con 0. El plugin de OpenCode lanza `node send.mjs` (`spawn(process.env.NODE ?? "node", [script], …)`, no `process.execPath`, que en OpenCode Desktop no es Node); no traga errores: deja un diagnóstico sin secretos por stderr, sin imprimir claves ni payload, y no rompe al agente. Los adaptadores viven en `scripts/telemetry/adapters/` (Claude, Cursor y Codex) y el plugin de OpenCode en `assets/opencode-plugin/`. No hay paridad inventada entre herramientas (p. ej. Cursor sin tokens oficiales).
- **Evaluación local:** `node "<carpeta de esta skill>/scripts/eval.mjs" <upsert-dataset|add-item|run>`. Datasets en `.phoenix/datasets/` (a mano o desde `--trace-id`, que usa el lector de spans de `/report-feedback`). El juez usa una API compatible con OpenAI: exige `PHOENIX_JUDGE_BASE_URL` y `PHOENIX_JUDGE_MODEL` (o `--judge-base-url` y `--model`), con `PHOENIX_JUDGE_API_KEY` opcional. No hay proveedor ni modelo por defecto; si falta configuración, falla con un mensaje claro antes de puntuar. `--ollama-host URL` es un alias explícito que usa `${URL}/v1` para un Ollama local. `run` guarda el experimento en `.phoenix/datasets/experiments/` y, con Phoenix arriba, lo registra como experimento y guarda cada puntuación del juez como evaluación y como anotación del span de origen; si Phoenix cae o rechaza, el resultado queda en local. `--no-phoenix-sync` desactiva la sincronización; sin juez, sale con código 2 nombrando la variable que falta. Sin runner del ciclo completo.
- **Qué sale del ordenador**: nada. Las trazas solo hablan con `PHOENIX_COLLECTOR_ENDPOINT` en local. `PHOENIX_TELEMETRY_ENABLED=false` apaga la analítica del producto Phoenix.
- **Ficheros editados a mano**: `apply` guarda el hash previo de cada fichero que escribe. Si `.phoenix/docker-compose.yml`, `.claude/settings.json` (hooks y sandbox de Claude), `.cursor/sandbox.json`, `.codex/config.toml`, `.cursor/hooks.json`, `.codex/hooks.json` o el plugin `.opencode/plugins/delivery-workflow-phoenix/index.ts` cambian fuera de la skill, `apply` los conserva y avisa en `warnings` sin pisarlos (`reset` igual). Repetir `apply` no cambia nada más.
- **Procesamiento de respuestas**: El script escribe JSON por stdout, con las claves en inglés. Los textos para la persona van en español. Si el código de salida no es 0, lee el error y comunícalo.
