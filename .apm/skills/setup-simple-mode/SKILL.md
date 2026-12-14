---
name: setup-simple-mode
description: "Activa o quita el simple mode con `.delivery-workflow.yml` en `staging`. Úsala una vez, antes de la primera tarea, si la persona trabaja sola."
---

### Herramienta: SETUP_SIMPLE_MODE

- **Descripción**: Úsala para activar el simple mode con la persona, o para volver al team mode. `check-status` lee el modo de `.delivery-workflow.yml` en `origin/staging`, así que el fichero tiene que estar commiteado en `staging` y subido. Esta skill lo deja ahí con un commit propio. Funciona igual en GitHub y en GitLab: solo usa git.
- **Comando de Terminal**: `bash "<carpeta de esta skill>/scripts/setup-simple-mode.sh" ORDEN [OPCIONES]`, desde la raíz del repositorio git.

La carpeta de esta skill es la que contiene este `SKILL.md`. Rutas por herramienta: `delivery-workflow/references/tool-paths.md`.

#### Especificación de Argumentos

1. **Orden** _(Obligatorio)_:
   - `detect`: no escribe nada. Escribe la rama actual, la rama por defecto de `origin`, si `staging` está en `origin`, si el fichero está en `origin/staging` y si hay cambios sin commit.
   - `apply`: cambia a `staging`, al día con `origin`, deja `.delivery-workflow.yml` con la línea `mode: simple`, hace el commit `chore: set the simple mode` y sube `staging`. Si el fichero ya decía eso, no hace commit. Para sin escribir nada si hay cambios sin commit, si la rama por defecto es `staging`, si falta `staging` en `origin` sin `--crear-staging` o si `staging` local tiene commits que no están en `origin`.
   - `reset`: vuelve al team mode. Cambia a `staging`, borra el fichero, hace el commit `chore: set the team mode` y sube `staging`. Si el fichero no está en `origin/staging`, no hace nada.
2. **`--crear-staging`** _(Opcional, solo con `apply`)_: si falta `staging` en `origin`, la crea desde la rama por defecto y la sube.

#### Flujo

1. Lanza `detect` y enseña a la persona el estado.
2. Si hay cambios sin commit, pide que los guarde antes y para.
3. Si falta `staging` en `origin`, pregunta si la creas desde la rama por defecto. Con su sí, `apply --crear-staging`; con su no, para.
4. Lanza `apply`. Di que la deja en `staging`: en simple mode se trabaja ahí.
5. Lanza la skill `check-status`: la línea tiene que ser `Mode: simple`. Si añade un motivo, comunícalo.
6. Pide a la persona que cambie dos ajustes del repositorio en el forge, porque el flujo no los toca:
   - Que `staging` no se pueda borrar. Al fusionar, GitHub ofrece borrar la rama, y el ajuste «Automatically delete head branches» la borra solo. En GitHub, una regla de rama con «Restrict deletions»; en GitLab, una rama protegida. Sin exigir pull request para subir a `staging`: el flujo sube ahí sus commits.
   - Que las pull requests solo se fusionen con merge commit. Con squash o rebase, `staging` y la rama por defecto divergen.

Para volver al team mode, lanza `reset` con la confirmación de la persona.

#### Reglas de Invocación Críticas

- **Tú hablas, el script no**: El script nunca pregunta. Las preguntas las haces tú y le pasas las respuestas como opciones.
- **Crear `staging` solo con confirmación**: `--crear-staging` sube una rama nueva a `origin`.
- **Procesamiento de respuestas**: El script escribe líneas `Clave: valor`. Si el código de salida no es 0, no ha escrito ni subido nada: comunica el texto.
