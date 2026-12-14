---
name: pull-changes
description: "Adelanta la rama base local a su remoto con fast-forward; con `--simple`, además cambia a `staging`. Úsala al empezar la tarea."
---

### Herramienta: PULL_CHANGES

- **Descripción**: Úsala para adelantar la rama base con un fast-forward desde `origin`. El orquestador la actualiza siempre, esté en la rama que esté. Si la rama base necesita un merge o un rebase, la integración la decide la persona.
- **Comando de Terminal**: `bash "<carpeta de esta skill>/scripts/pull-changes.sh" [--simple]`

El comando se lanza desde la raíz del repositorio git. La carpeta de esta skill es la que contiene este `SKILL.md`. Rutas por herramienta: `delivery-workflow/references/tool-paths.md`.

#### Especificación de Argumentos

Sin argumentos, adelanta la rama base local a la de `origin`. La rama base es `GIT_WORKFLOW_BASE` si está definida, si no `staging` si existe en `origin`, y si no la rama por defecto del remoto. Se queda en la rama en la que estaba.

En simple mode, `--simple` exige que la rama base sea `staging`. Al terminar con éxito, estás en `staging` en el mismo commit que `origin/staging`.

Si Git rechaza el cambio de rama porque sobrescribiría cambios locales, el comando devuelve un error. Sigues en la rama original con los cambios preparados y sin preparar tal como estaban. La rama local `staging` conserva su commit anterior. Si aún no existía, Git no la crea. El `fetch` previo sí puede haber actualizado `origin/staging`.

En un worktree, si la rama base está abierta en otro worktree, git no deja moverla: el script la deja como está, lo dice y sale con 0, porque `manage-branch` crea la rama de trabajo desde `origin/<base>`, que el `fetch` ya dejó al día. Con `--simple` sale con 1: en simple mode se trabaja en `staging` desde la copia que la tiene abierta.

#### Reglas de Invocación Críticas

- **Procesamiento de respuestas**: El script escribe la rama base y en qué commit quedó. Si el código de salida no es 0, la rama base no se pudo adelantar. Comunica el texto y deja la integración para la persona. La rama en la que estabas no importa.
