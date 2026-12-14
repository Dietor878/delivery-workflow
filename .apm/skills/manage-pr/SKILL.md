---
name: manage-pr
description: "Abre la PR de la rama contra la base, en draft salvo simple mode, con etiqueta y autores. La usa el orquestador al dejar la tarea escrita."
---

### Herramienta: MANAGE_PR

- **Descripción**: Úsala desde el orquestador para abrir la pull request contra la rama base, directamente en draft (sin draft en simple mode), asignada a la cuenta del token y con la etiqueta del tipo, en una misma invocación. Para enlazar la issue, usa `link-pr-to-issue`.
- **Comando de Terminal**: `bash "<carpeta de esta skill>/scripts/manage-pr.sh" "[RAMA]" "[TITULO]" "[CUERPO]" "[TIPO]" "[BASE]" [--simple-mode]`

El comando se lanza desde la raíz del repositorio git. La carpeta de esta skill es la que contiene este `SKILL.md`. Rutas por herramienta: `delivery-workflow/references/tool-paths.md`. En GitHub requiere GitHub CLI y el `FORGE_TOKEN` del `.env` del proyecto: la cuenta del token será el autor de la PR y `--assignee "@me"` la persona asignada. El script usa el token del `.env`, no la sesión de `gh`.

En GitLab el comando es el mismo y abre un merge request, en draft por el prefijo `Draft:` del título, con `curl` y el `FORGE_TOKEN` del `.env`. Una línea del cuerpo que empiece por un comando de GitLab, como `/close`, se rechaza, también dentro de un bloque de código, porque GitLab la ejecutaría: pon un espacio delante de la barra.

GitLab no admite forks en este flujo: en un fork, el script avisa, y no ve ni abre merge requests hacia el proyecto original. Comunica el aviso.

Fuente de la forma del cuerpo: [github-pr](https://www.skills.sh/gentleman-programming/gentleman-skills/github-pr), adaptada a este paquete.

#### Especificación de Argumentos

1. **RAMA** _(Obligatorio)_: La rama subida, que se pasa como `--head`.
2. **TITULO** _(Obligatorio)_: El título de la issue, con su misma forma: En inglés, de menos de 72 caracteres, empieza por un verbo en imperativo con mayúscula (`Add`, `Fix`, `Document`…), sin el tipo delante, sin número de issue y sin punto final. Ejemplo: `Add a delivery-workflow test note`, no `docs: añadir nota de prueba`. Si te llega en español o con el tipo delante, tradúcelo y reescríbelo antes de seguir. El script lo comprueba con `check-title.sh` y no abre la PR si no pasa.
3. **CUERPO** _(Obligatorio)_: Ruta de un fichero temporal con la descripción en español y la plantilla del tipo, `<carpeta de esta skill>/assets/<tipo>-pull-request.md`. Deja la sección Issue con `Closes #` sin número: lo completa `link-pr-to-issue`. Si el tipo no tiene plantilla, usa la más cercana.

   En GitHub, un `#N` (número de issue) **solo puede ir en la línea `Closes #` / `Closes #N`**. En `## Cómo probarlo`, comentarios HTML y bloques de código se acepta. En `## Por qué` o `## Qué ha cambiado` se rechaza. `Closes #` sin número se mantiene; `link-pr-to-issue` pone el número después. El error indica fichero y línea; no se llama a `gh pr create`. En GitLab se sigue rechazando cualquier `#N` en el cuerpo.
4. **TIPO** _(Obligatorio)_: `feat`, `fix`, `docs`, `refactor`, `test`, `chore` o `knowledge`. Es también la etiqueta.
5. **BASE** _(Opcional)_: La base con la que se creó la rama, si no es la rama base detectada.
6. **--simple-mode** _(Opcional, al final)_: Solo en simple mode, con RAMA `staging` y BASE la rama por defecto: la pull request se abre lista, sin draft.

#### Reglas de Invocación Críticas

- **Etiqueta**: El script crea la etiqueta del tipo si falta, con `ensure-label.sh`. Si la cuenta no puede crearla, abre la PR sin etiqueta y lo dice: comunícalo.
- **PR existente**: Si ya hay una PR abierta de esa rama hacia la base, el script devuelve su URL sin tocarla. Para actualizarla, usa `edit-pull-request` para el cuerpo y conserva la línea `Closes #N`. Usa `assign-author` y `manage-draft` cuando haga falta.
- **Título**: Si el script dice que el título no vale, corrígelo según el mensaje y vuelve a lanzarlo.
- **Procesamiento de respuestas**: Si el código de salida es 0, devuelve la URL y la base, y confirma el draft (o que quedó lista, con `--simple-mode`), la asignación y la etiqueta. Si falla, comunica el error.
