---
name: setup-langfuse
description: "Activa el monitoreo local con Langfuse (Docker en localhost, telemetría y claves en `.env`), opcional y con `--tool`. Úsala cuando la persona quiera trazas privadas del ciclo; sin ella, `apm install` no añade nada."
---

### Herramienta: SETUP_LANGFUSE

- **Descripción**: Úsala para dejar Langfuse privado en el equipo como canal de monitoreo del paquete. Hace esto:
  - Comprueba Docker y el estado de contenedores, hooks, sandbox y variables (sin revelar secretos).
  - Con `apply`, deja Langfuse v4 bajo `.langfuse/` (imágenes fijas, puertos en `127.0.0.1`, `TELEMETRY_ENABLED=false`), escribe `LANGFUSE_*` en el `.env`, documenta las claves en `.env.example`, permite `localhost` en el sandbox del proyecto y registra hooks/plugins según `assets/adapter-design.json` (script común en `scripts/telemetry/send.mjs` + adaptadores).
  - Con `reset`, desactiva hooks/plugins y revierte el sandbox; con `--drop-data` borra los datos locales de inmediato.
  - **Retención:** las trazas locales se documentan con política de **30 días**. `reset --drop-data` las borra de inmediato (pide confirmación a la persona antes).

  Sin lanzar esta skill, el paquete no cambia de comportamiento. Activar el monitoreo implica Docker. La matriz de capacidades por herramienta está en `assets/telemetry-capability-matrix.json`.
- **Comando de Terminal**: `node "<carpeta de esta skill>/scripts/setup-langfuse.mjs" ORDEN --tool HERRAMIENTA [OPCIONES]`, desde la raíz del repositorio.

La carpeta de esta skill es la que contiene este `SKILL.md`. Rutas por herramienta: `delivery-workflow/references/tool-paths.md`. Requiere Node 24+ y Docker para `apply` (salvo pruebas con `--skip-docker`).

#### Especificación de Argumentos

1. **Orden** _(Obligatorio)_:
   - `detect`: no escribe nada. Devuelve el estado de Docker, contenedores, hooks/plugins, sandbox y si existen variables `LANGFUSE_*` (sin valores). En OpenCode, `hooks.opencode` verifica que el plugin carga, `ctx.event.subscribe` existe y un envío de prueba real funciona, no solo que `index.ts` existe.
   - `apply`: comprueba requisitos; si faltan, para sin dejar el monitoreo a medias. Levanta o reutiliza Langfuse en `.langfuse/`, escribe claves en el `.env`, documenta en `.env.example`, actualiza el sandbox de la herramienta y registra solo su adaptador, condicionado a `LANGFUSE_HOST`. Quita los adaptadores de otras herramientas que esta skill registró antes: Cursor importa los hooks de `.claude/` y duplicaría los eventos.
   - `reset`: desactiva hooks/plugins y revierte lo que `apply` escribió en sandbox y registro. Con `--tool`, solo los de esa herramienta, y conserva claves, compose y datos. Con `--drop-data` borra además los datos bajo `.langfuse/` de inmediato (la skill pide confirmación a la persona antes).
2. **`--tool`** _(Obligatorio en `detect` y `apply`)_: `opencode`, `claude`, `cursor` o `codex`, la misma que en `apm install --target`. Sin él, el script para con código 2. Si la persona no la dijo, pregúntala.
3. **`--drop-data`** _(Opcional, solo con `reset`)_.
4. **`--root RUTA`** _(Opcional)_: raíz del proyecto; por defecto la del repositorio git.
5. **`--skip-docker`** _(Opcional)_: no llama a Docker (solo para pruebas o cuando ya gestionas el compose a mano). Con `apply` escribe ficheros pero no arranca contenedores.

#### Variables

| Clave | Dónde | Notas |
| --- | --- | --- |
| `LANGFUSE_HOST` | `.env` | Interruptor de envío. Sin ella (o vacía), los hooks no envían. Valor típico: `http://127.0.0.1:3000`. |
| `LANGFUSE_PUBLIC_KEY` | `.env` | Clave pública del proyecto Langfuse local. |
| `LANGFUSE_SECRET_KEY` | `.env` | Clave secreta del proyecto Langfuse local. |
| `LANGFUSE_JUDGE_BASE_URL` | `.env` | Punto de acceso compatible con OpenAI del juez. Sin valor por defecto: la persona elige el proveedor. |
| `LANGFUSE_JUDGE_API_KEY` | `.env` | Credencial opcional del proveedor del juez; se envía como `Bearer`. |
| `LANGFUSE_JUDGE_MODEL` | `.env` | Modelo del juez. Sin valor por defecto: hay que configurarlo. |

`apply` no escribe valores para las tres claves del juez si no existen ya: las deja documentadas, vacías, en `.env.example`. Las claves del juez solo se usan con `eval.mjs`; no afectan al envío de trazas.

#### Reglas de Invocación Críticas

- **Tú hablas, el script no**: El script nunca pregunta. Las preguntas y la confirmación de `--drop-data` las haces tú.
- **Flujo**:
  1. Lanza `detect`. Si falta Docker u otro requisito, enseña el detalle y para.
  2. Muestra el estado (sin secretos) y pregunta si aplica el monitoreo.
  3. Lanza `apply`. Avisa del consumo de Docker y de la retención de **30 días**.
  4. Recuerda recargar la herramienta. Si el `apm.yml` del proyecto (o del paquete) declara `executables` y APM tiene el gate activo, pide `apm approve venturars/delivery-workflow` (o `apm approve --pending`) para los hooks ejecutables.
- **Trazas:** una traza por sesión del orquestador: el `traceId` sale de la sesión raíz (`scripts/telemetry/correlation.mjs`), y los subagentes, que en opencode y Cursor llegan con otra sesión, se resuelven hacia ella. Cada subagente es un span hijo con `spanId` estable; su parada lleva la hora de arranque y `duration_ms`.
- **Telemetría:** el módulo `scripts/telemetry/send.mjs` enmascara secretos, encola bajo `.langfuse/telemetry-queue/` si el envío falla, siempre sale 0 y `main().finally(() => process.exit(0))`. El plugin OpenCode lanza `node send.mjs` (`spawn(process.env.NODE ?? "node", [script], …)`, no `process.execPath`, que en OpenCode Desktop no es Node); no traga errores: diagnóstico no-secret por stderr sin imprimir claves ni payload, sin romper el agente. Los adaptadores viven en `scripts/telemetry/adapters/` (Claude/Cursor/Codex) y el plugin OpenCode en `assets/opencode-plugin/`. Sin paridad inventada entre herramientas (p. ej. Cursor sin tokens oficiales).
- **Evaluación local:** `node "<carpeta de esta skill>/scripts/eval.mjs" <upsert-dataset|add-item|run>`. Datasets en `.langfuse/datasets/` (manual o desde `--trace-id`). El juez usa una API compatible con OpenAI: exige `LANGFUSE_JUDGE_BASE_URL` y `LANGFUSE_JUDGE_MODEL` (o `--judge-base-url` y `--model`), con `LANGFUSE_JUDGE_API_KEY` opcional. No hay proveedor ni modelo por defecto; si falta configuración, falla con mensaje claro antes de puntuar. `--ollama-host URL` es un alias explícito que usa `${URL}/v1` para un Ollama local. `run` guarda el experimento en `.langfuse/datasets/experiments/` y, salvo `--no-langfuse-scores`, publica scores en Langfuse. Sin runner del ciclo completo.
- **Qué sale del ordenador**: las trazas no salen; solo hablan con `LANGFUSE_HOST` en local. `TELEMETRY_ENABLED=false` apaga la telemetría anónima del producto Langfuse.
- **Ficheros editados a mano**: `apply` guarda el hash previo de cada fichero que escribe. Si `.claude/settings.json` (hooks y sandbox de Claude), `.cursor/sandbox.json`, `.codex/config.toml`, `.cursor/hooks.json`, `.codex/hooks.json` o el plugin `.opencode/plugins/delivery-workflow-langfuse/index.ts` cambian fuera de la skill, `apply` los conservan y avisan en `warnings` sin pisarlos (`reset` igual). Re-aplicar `apply` no regenera el plugin roto ni borra un arreglo local; escribe la plantilla corregida.
- **Procesamiento de respuestas**: El script escribe JSON por stdout, con las claves en inglés. Los textos para la persona van en español. Si el código de salida no es 0, lee el error y comunícalo.
