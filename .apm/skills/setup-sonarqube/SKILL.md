---
name: setup-sonarqube
description: "Activa el análisis de SonarQube, apagado por defecto: guía el proyecto en SonarCloud (o en tu Server con su URL), escribe sonar-project.properties y el workflow, fija SONAR_TOKEN como secreto y corre la primera instantánea. Úsala si la persona quiere SonarQube; sin ella, `apm install` no añade nada."
---

### Herramienta: SETUP_SONARQUBE

- **Descripción**: Úsala para activar el análisis de SonarQube con la persona: crear el proyecto en SonarCloud (o apuntar a su SonarQube Server), escribir `sonar-project.properties` y el workflow de análisis, fijar `SONAR_TOKEN` como secreto del repositorio y correr la primera instantánea local. Sin esta skill no se instala ni se configura nada de SonarQube. El análisis en CI es un workflow de GitHub Actions: otros forges quedan fuera.
- **Comando de Terminal**: `node "<carpeta de esta skill>/scripts/setup-sonarqube.mjs" ORDEN [OPCIONES]`, desde la raíz del repositorio.

La carpeta de esta skill es la que contiene este `SKILL.md`. Rutas por herramienta: `delivery-workflow/references/tool-paths.md`. Requiere Node 24+, `gh` y el `FORGE_TOKEN` del `.env` del proyecto con permiso de administración sobre el repositorio: el script lanza `gh` con ese token (`GITHUB_TOKEN` vale de respaldo), no con la sesión de `gh`.

#### Especificación de Argumentos

1. **Orden** _(Obligatorio)_:
   - `detect`: no escribe nada. Devuelve el repositorio (`owner/repo`), su rama predeterminada, si `gh` responde con el token del proyecto (`gh.available` y, si no, `gh.reason`), el estado de `sonar-project.properties` y del workflow (`ausente`, `igual` o `editado`; `igual` es un fichero con la marca de la skill y el hash intacto), si `SONAR_TOKEN` está en el `.env` (`envFile.sonarTokenInEnv`), si el `.env` está en `.gitignore` (`envFile.envInGitignore`) y si `SONAR_TOKEN` ya existe como secreto del repo (`secret.enRepo`, `null` si no se pudo consultar). También trae `vias`: las tres vías de análisis local, siempre las tres, listas o no, cada una con su `motivo` y qué `implica`. Nunca devuelve el valor de un secreto. Falla si el remoto no es de GitHub.
   - `apply`: escribe `sonar-project.properties` (con `sonar.projectKey`, `sonar.organization` en Cloud, las exclusiones por defecto y una cabecera con el comando repetible de la instantánea) y el workflow de GitHub Actions (análisis en cada PR y push a la base), ambos con la marca de la skill y el hash; y fija `SONAR_TOKEN` del `.env` como secreto del repo vía `gh`, pasando el valor por la entrada estándar. Da un `result` por elemento: `creado`, `igual`, `actualizado` o `conservado`. GitHub nunca devuelve el valor de un secreto: si ya existía, se vuelve a fijar con el valor del `.env` y queda `actualizado` (repetir `apply` es seguro y converge). Si `gh` falla a mitad, el error lista qué quedó hecho y qué no: repetir `apply` termina el trabajo. Devuelve `snapshot` con las tres vías para que muestres el menú. El script para sin escribir ni fijar nada si falta `SONAR_TOKEN` (en el `.env` y como secreto), si el token de `gh` no tiene permiso de administración o si falta `--project-key` o `--organization` (en Cloud). No hace commit, push ni PR. Nunca imprime valores de secretos.
   - `reset`: quita los ficheros que tienen la marca de la skill y el hash intacto; los editados o sin marca se conservan y se avisa. `SONAR_TOKEN` queda listado como secreto pendiente (`secret.pendiente`): bórralo a mano en «Settings → Secrets and variables → Actions» si la persona quiere. Da un `result` por elemento: `quitado`, `ausente` o `conservado`. No hace commit.
   - `analyze`: corre la instantánea local con la vía dada. Antes de subir valida de punta a punta contra la API: el token (`/api/authentication/validate`), que el `sonar.projectKey` existe y que `sonar-project.properties` declara `sonar.projectKey` (y `sonar.organization` si va a SonarCloud). Al terminar, el dashboard de Sonar queda poblado. Sale con código 6 si algo falla, con el motivo y sin repetir el stdout completo; lo escrito por `apply` queda en pie. Nunca instala nada.
2. **`--base RAMA`** _(Opcional)_: la rama base de las PR y del push que dispara el análisis; por defecto `staging` si existe en el remoto y, si no, la rama predeterminada. Se rechaza si tiene caracteres que rompan el YAML.
3. **`--project-key CLAVE`** _(Obligatorio en `apply`)_: el `sonar.projectKey`. No es un secreto: puede ir por el chat. Letras, números y «_ . : -», empezando por letra o número.
4. **`--organization ORG`** _(Obligatoria en `apply` en Cloud)_: la organización de SonarCloud. No es un secreto. En modo Server se ignora (y se avisa): `sonar.organization` es solo de SonarCloud.
5. **`--host-url URL`** _(Opcional)_: entra en modo Server y fija `SONAR_HOST_URL` con esa URL en el workflow y en el análisis local. Sin ella, todo apunta a SonarCloud. La URL no es un secreto. En `analyze`, si no se da, se lee `SONAR_HOST_URL` del `.env` y, si no está, se usa `https://sonarcloud.io`.
6. **`--via docker|npx|cli`** _(Opcional en `apply`, obligatoria en `analyze`)_: la vía de la instantánea local. En `apply` fija la cabecera del comando repetible a esa vía; sin ella, la cabecera trae los tres comandos.
7. **`--skip-snapshot`** _(Opcional)_: en `apply`, termina el setup sin instantánea: `snapshot.estado` sale `omitido` y la verificación local queda pendiente (el CI se valida en la primera PR).
8. **`--root RUTA`** _(Opcional)_: raíz del proyecto; por defecto la del repositorio git. Sin valor es un error.

#### Flujo

0. **Proyecto en SonarCloud.** Antes de pedir nada, comprueba con `detect` que el `.env` está en `.gitignore` (`envFile.envInGitignore`) y avisa si no, antes de pedir el token. Pregunta si la persona ya tiene el proyecto en SonarCloud y el token en el `.env`; si es así, salta este paso. Si no, guíala en el chat, paso a paso, esperando su confirmación en cada uno:
   1. Entrar en `https://sonarcloud.io` con la cuenta de GitHub del repo.
   2. Camino recomendado: importar el repositorio («Import an organization», elegir la organización de GitHub y marcar el repo). Exige permiso de administración sobre el repo. El proyecto queda ligado desde el inicio y la decoración de PRs sale sola. En la importación, o después en «Administration → New code», la persona elige la definición de new code (recomendado: «Previous version»).
   3. Si prefiere crear el proyecto a mano («Create project»), dile que puede ligarlo al repo después en «Administration → Repository binding» sin perder datos ni historial, con permiso de administración del proyecto y dentro de la misma organización. La skill no falla por elegir este camino.
   4. Generar el token en «My Account → Security»: copiarlo directo a una línea `SONAR_TOKEN=…` del `.env`, sin pegarlo en el chat.
   Con un SonarQube Server existente, en vez de este paso pide su URL (`--host-url`) y el token que genera el Server en su «My Account».
1. Lanza `detect` y muestra el estado: repositorio, rama predeterminada, ficheros (`ausente`, `igual`, `editado`), `SONAR_TOKEN` en el `.env` y como secreto, y las tres vías. Si `gh.available` es `false`, di `gh.reason` y para: si es un 403, el token del `.env` no tiene permiso de administración; el resto del setup se hace a mano (fijar el secreto y copiar las plantillas).
2. Pregunta la rama base, una sola. Por defecto, `staging` si existe en el remoto y, si no, la rama predeterminada.
3. Pregunta `sonar.projectKey` y `sonar.organization` (pueden ir por el chat; no son secretos), o la URL del Server si lo hay. Sugerencia: para un repo `owner/repo`, lo típico es la clave `owner_repo`.
4. Comprueba que `SONAR_TOKEN` está en el `.env` (`envFile.sonarTokenInEnv` de `detect`). Si falta, pide que la persona lo añada sin pegarlo en el chat.
5. **Menú de vías, siempre visible.** Muestra las tres vías con su estado, su motivo y qué implica, y deja que la persona elija libremente, aunque la elegida no esté lista, o que salte la instantánea:
   - **Docker** (contenedor con el daemon respondiendo): nada instalado en la máquina.
   - **npx `@sonar/scan`** (Node y Java 17+): el paquete se descarga en la caché de npx.
   - **CLI `sonar-scanner`** instalada.
   Si elige una vía que no está lista, guíala para dejarla (instalar Docker Desktop, un JDK 17, o descargar la CLI), paso a paso y con su confirmación en cada uno: nunca instales nada por iniciativa propia. Si no quiere preparar ninguna, ofrece saltar la instantánea.
6. Lanza `apply` con `--project-key`, `--organization` (en Cloud), `--base` si cambió la sugerida, `--host-url` en Server, `--via` si hay vía elegida y `--skip-snapshot` si la persona la saltó.
7. Muestra la tabla final con el `result` de cada fichero y del secreto, y los avisos. Si `apply` falló a mitad, di qué quedó hecho y propón repetirlo.
8. Instantánea: con vía elegida, lanza `analyze --via …` (y `--host-url` en Server) y muestra el resultado. Si se saltó o no había ninguna vía lista, el setup queda completo: di que la verificación local queda pendiente y que el CI se valida en la primera PR.
9. Informa del plan Free de SonarCloud, sin que el setup falle por ello: el check del estado del gate en la PR (y el bloqueo del merge si falla) es del plan Team y superiores según la tabla oficial de comparación; en Free el análisis de PR solo corre si la rama base es la principal; la verificación real es la primera PR.
10. Aconseja borrar `SONAR_TOKEN` del `.env` ahora que está en el secreto del repo. No lo borres tú.
11. Recuerda que el workflow solo analiza cuando está en la rama que dispara el trigger: si la base no es la predeterminada, la persona lo lleva también a la base. El commit y el merge son de la persona: la skill no hace commit, push ni PR.

Para quitar el análisis, lanza `reset`: quita los ficheros intactos, conserva los editados y lista `SONAR_TOKEN` como secreto pendiente; ofrécele borrarlo a mano en «Settings → Secrets and variables → Actions».

El comando repetible de la instantánea viaja en la cabecera del propio `sonar-project.properties` y está explicado por vía en `references/local-analysis.md`, sin rutas del paquete ni del agente.

#### Reglas de Invocación Críticas

- **Tú hablas, el script no**: El script nunca pregunta. Las preguntas las haces tú y le pasas las respuestas como opciones.
- **El token nunca pasa por el chat**: La persona añade `SONAR_TOKEN=…` a su `.env` ella misma. El script lo lleva al secreto del repo por la entrada estándar; nunca lo imprime. Si `.env` no está en `.gitignore`, avísalo antes de pedirle el token. El `sonar.projectKey`, la organización y la URL del Server no son secretos y sí pueden ir por el chat.
- **Nunca instales nada por tu cuenta**: La preparación de una vía no lista se guía y se confirma con la persona paso a paso. `analyze` tampoco instala: corre la vía tal cual está.
- **Cloud por defecto, Server solo con su URL**: Sin `--host-url`, todo apunta a SonarCloud. Un SonarQube Server entra solo con `--host-url`, y el workflow fija `SONAR_HOST_URL` con esa URL.
- **Los ficheros editados se conservan**: Un fichero sin marca o con el hash roto cuenta como editado y no se pisa; dilo.
- **Solo GitHub**: Un remoto que no sea de GitHub sale con código 3: el análisis en CI es un workflow de GitHub Actions.
- **Procesamiento de respuestas**: El script escribe JSON por stdout, con las claves en inglés. Los textos para la persona van en español. Si el código de salida no es 0, lee el error y comunícalo. Usa solo lo que devuelve el script.
