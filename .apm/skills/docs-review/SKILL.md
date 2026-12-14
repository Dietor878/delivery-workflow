---
name: docs-review
description: "Comprueba la documentación de raíz del repositorio y crea desde plantillas la que falte, sin pisar ficheros existentes. Úsala tras `apm install` en un proyecto consumidor; `AGENTS.md` queda para `setup-constitution`."
---

### Herramienta: DOCS_REVIEW

- **Descripción**: Úsala para dejar al día la documentación habitual en la **raíz** del repositorio: comprueba qué ficheros existen, **crea los ausentes** con plantillas y, sobre los que ya hay, devuelve **sugerencias** de mejora. No sustituye `setup-compliance` (`docs/`), `setup-constitution` (`docs/CONSTITUTION.md` y `AGENTS.md`) ni `setup-docs-rag`.
- **Comando de Terminal**: `node "<carpeta de esta skill>/scripts/docs-review.mjs" ORDEN [OPCIONES]`, desde la raíz del repositorio.

La carpeta de esta skill es la que contiene este `SKILL.md`. Rutas por herramienta: `delivery-workflow/references/tool-paths.md`. La lanzas con `/docs-review` (en Codex, `$docs-review`). Requiere Node 24 o superior. `apm install` no la ejecuta: la lanza la persona.

#### Especificación de Argumentos

1. **Orden** _(Obligatorio)_:
   - `detect`: no escribe nada. Devuelve JSON con `files`: por cada documento de raíz, `state` (`ausente`, `existe` u `omitido` para `AGENTS.md`), `file` o `found`, y `suggestions` si ya existe. `changelog` admite `CHANGES.md` como alternativa a `CHANGELOG.md`. `license` admite `LICENCE`.
   - `write`: crea **solo** el documento indicado si ninguna ruta canónica ni alternativa existe. Devuelve JSON con `doc`, `file` y `result` (`creado` o `conservado`).
2. **`--doc`** _(con `write`, obligatorio)_: `readme`, `license`, `notice`, `contributing`, `changelog`, `security`, `code_of_conduct` o `env_example`. No incluye `agents`.
3. **`--from FICHERO`** _(con `write`, obligatorio)_: contenido ya relleno, sin comentarios HTML de plantilla.
4. **`--root RUTA`** _(Opcional)_: raíz del proyecto si no es el repositorio git actual.

#### Plantillas

Están en `<carpeta de esta skill>/assets/`. Léelas al preparar el contenido para cada `--doc`. La de cada fichero termina en `.template.md` salvo `LICENSE.template`, `NOTICE.template` y `env.example.template`.

Lee `assets/reference.md` antes de redactar ([sergiocortessat/job-helper](https://github.com/sergiocortessat/job-helper)). Resumen: README con `Requisitos`, `Arranque`, `Cuando algo falla`, `Documentación` y `Desarrollo con agentes` (el uso diario va en `docs/USAGE.md`); `NOTICE` en tres líneas; contribución en `docs/CONTRIBUTING.md` si existe la carpeta `docs/`; `CHANGELOG`, `SECURITY` y `CODE_OF_CONDUCT` en raíz son opcionales.

#### Ficheros y delegación

| Fichero | Responsable |
| --- | --- |
| `README.md`, `LICENSE`, `NOTICE`, `CONTRIBUTING.md` o `docs/CONTRIBUTING.md`, `.env.example` (opcional) | `docs-review` |
| `CHANGELOG.md` / `CHANGES.md`, `SECURITY.md`, `CODE_OF_CONDUCT.md` (opcionales) | `docs-review` si el equipo los pide |
| `AGENTS.md`, `docs/CONSTITUTION.md`, `CLAUDE.md` | `setup-constitution` |
| `docs/` de compliance | `setup-compliance` |

Si `AGENTS.md` falta o está vacío, `detect` lo marca y la skill remite a `/setup-constitution`. **No** lo crea con `write`.

#### Reglas de Invocación Críticas

- **Tú hablas, el script no**: El script no entrevista ni elige licencia. Tú lees README, manifiestos y `detect`, rellenas las plantillas (sin comentarios HTML ni placeholders) y pasas el contenido con `--from`.
- **Nunca pisa**: Si el fichero o una variante admitida ya existe, `write` devuelve `conservado` sin tocarlo. No regenera ni completa documentos existentes.
- **Rechazos**: `write` sale con código distinto de 0 si faltan secciones `##` obligatorias (plantillas markdown), quedan comentarios HTML, placeholders (`TODO`, `TBD`, `[PROJECT_NAME]`, …) o enlaces relativos rotos. Corrige el contenido y repite.
- **`.env.example`**: es opcional. Pregunta si el proyecto usa variables de entorno antes de crearlo.
- **Licencia**: no deduzcas la licencia. Si falta `LICENSE`, la persona elige; puedes proponer Apache-2.0 solo si el equipo ya la usa o lo confirma. El texto completo va en `LICENSE`, no solo el identificador SPDX.
- **Flujo**:
  1. Lanza `detect` y muestra una tabla `fichero | estado | acción recomendada`.
  2. Para cada `ausente`, lee la plantilla, rellénala con datos del repo (nombre, URL remota si hay git, comandos del manifiesto) y confirma con la persona.
  3. Escribe en orden que respete enlaces relativos: `readme` y `license` antes que `contributing` si enlazan entre sí.
  4. Lanza `write --doc … --from …` por cada fichero nuevo.
  5. Para `existe`, lista las `suggestions` del JSON sin editar el fichero salvo que la persona lo pida aparte.
  6. Recuerda revisar y commitear; la skill no hace commit.
- **Sin solapamiento**: No copies a la raíz documentos que pertenecen a `setup-compliance`. Si el README enlaza a `docs/…` inexistente, la sugerencia puede citar `/setup-compliance` o `/setup-constitution` según el caso.
- **Procesamiento de respuestas**: El script escribe JSON. Si el código de salida no es 0, comunica el mensaje; un `write` rechazado no escribe nada.