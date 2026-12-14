---
name: interview-with-repo
description: "Entrevista en tandas sobre un cambio de este repositorio leyendo el código en vez de preguntar lo que ya responde. La llama `help-me-to-think`."
---

### Herramienta: INTERVIEW_WITH_REPO

- **Descripción**: Úsala cuando el cambio vive en este proyecto. Va la primera. Si al terminar quedan decisiones que el proyecto no responde, `help-me-to-think` sigue con `interview-free`. Para crear la issue, la rama o la pull request, usa `manage-issue`, `manage-branch` o `manage-pr`.
- **Inspiración**: [grill-with-docs](https://www.skills.sh/mattpocock/skills/grill-with-docs), de Matt Pocock. Esta versión cambia la forma: tandas de preguntas con respuesta recomendada, y deja el resultado en el resumen en vez de en ficheros. La original no hace falta instalarla.

#### Cómo entrevistar

1. Antes de la primera tanda, lanza el subagente `repo-reader` con la idea de la persona y las rutas e issues que nombra. Devuelve un resumen con código, documentación, referencias y lo que el repositorio no responde, con sus rutas e issues. Pregunta con ese resumen.
2. Haz las preguntas que necesites en cada tanda, cada una con su respuesta recomendada. Espera las respuestas antes de la tanda siguiente.
3. Durante la entrevista no leas ficheros del repositorio ni issues. Si una respuesta abre una duda que el resumen no cubre, lanza `repo-reader` otra vez con esa pregunta concreta: continuado si la herramienta lo permite, nuevo si no. Si la respuesta está en el resumen, no preguntes eso. Si `repo-reader` dice que no pudo leer algo que nombró la persona, pregúntaselo a la persona.
4. Cuando un término quede claro, dilo con las palabras del proyecto.
5. Si el resumen dice que el proyecto no tiene `docs/ARCHITECTURE.md` y la tarea lo hará crear, pregunta si es un solo dominio o varios subdominios con poco en común, con la respuesta recomendada «un solo dominio, solo por capa». No lo preguntes si lo que el resumen dice del árbol y el framework, o la petición, ya lo responden. La respuesta va al resumen como decisión para `concept-developer`.
6. Devuelve qué hay que hacer, cómo se comprueba y qué decisiones no están en el proyecto. Deja los términos y las decisiones en ese resumen, no en ficheros de glosario ni de decisión. El resumen único lo cierra `help-me-to-think` cuando ya no quede otra entrevista.
