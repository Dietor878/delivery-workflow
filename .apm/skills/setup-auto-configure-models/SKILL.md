---
name: setup-auto-configure-models
description: "Activa en `apm.yml` los scripts lifecycle que ejecutan `configure-models` tras `apm install` o `apm update`. Úsala después del primer `/configure-models` para no repetirlo a mano."
---

### Herramienta: SETUP_AUTO_CONFIGURE_MODELS

- **Descripción**: Escribe en el `apm.yml` del proyecto entradas `lifecycle.post-install` y `lifecycle.post-update` que llaman a `post-apm-apply.mjs` del paquete. Tras `apm lifecycle trust`, APM ejecuta ese script al instalar o actualizar dependencias y restaura modelos (y quita `skills:` en opencode). La persona debe confiar el bloque con `apm lifecycle trust`.
- **Comando de Terminal**: `node "<carpeta de esta skill>/scripts/setup-auto-configure-models.mjs" ORDEN [OPCIONES]`, desde la raíz del repositorio git.

La carpeta de esta skill es la que contiene este `SKILL.md`. Rutas por herramienta: `delivery-workflow/references/tool-paths.md`.

#### Especificación de Argumentos

1. **Orden** _(Obligatorio)_:
   - `detect`: devuelve si existen `apm.yml`, el wrapper `post-apm-apply.mjs` y el estado de cada evento (`ausente`, `igual`, `desincronizado`). No escribe.
   - `apply`: quita entradas antiguas de esta skill, escribe las dos entradas gestionadas y deja el resto del `lifecycle` intacto. Da `apmYml: actualizado` o `igual`.
   - `reset`: quita solo entradas cuya descripción lleva `(setup-auto-configure-models)`.
2. **`--root RUTA`** _(Opcional)_: raíz del proyecto; por defecto la del repositorio git.

#### Flujo

1. Comprueba que el paquete está instalado (`post-apm-apply.mjs` en `<carpeta de la skill configure-models>/scripts/`).
2. Si la persona aún no configuró modelos, di que ejecute antes `/configure-models` una vez para guardar elecciones; el lifecycle solo restaura lo guardado o aplica propuesta con `apply`.
3. Lanza `detect` y muestra el estado de `post-install` y `post-update`.
4. Pregunta si activa la automatización. Con su sí, lanza `apply`.
5. Indica que ejecute `apm lifecycle trust` en la raíz del proyecto (una vez por máquina, y otra vez si cambia el bloque `lifecycle:`).
6. Opcional: `apm lifecycle test post-update --execute` tras confiar, para comprobar el script.

Para desactivar, lanza `reset` con confirmación.

#### Reglas de Invocación Críticas

- **Tú hablas, el script no**: El script nunca pregunta. Las preguntas las haces tú.
- **No ejecutes `apm lifecycle trust` por la persona**: solo recuérdalo.
- **Procesamiento de respuestas**: Salida JSON. Código distinto de 0: comunica el mensaje de error.