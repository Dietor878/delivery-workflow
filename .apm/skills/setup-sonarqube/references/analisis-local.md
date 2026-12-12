# Análisis local de SonarQube

La instantánea local es la orden repetible: corre el scanner desde la raíz del proyecto y sube el análisis, dejando el dashboard poblado desde el primer día. El comando de cada vía viaja en la cabecera del propio `sonar-project.properties`, sin rutas del paquete ni del agente: el fichero se queda en el repo y sirve sin esta skill.

## Qué valida `analyze` antes de subir

1. `SONAR_TOKEN` en el `.env` (nunca lo imprime; va al scanner por el entorno).
2. `sonar-project.properties` en la raíz, con `sonar.projectKey` declarado y, si va a SonarCloud, `sonar.organization`.
3. El token contra la API (`/api/authentication/validate`) y que el `sonar.projectKey` existe y el token lo ve.
4. Que la vía elegida está lista (daemon de Docker, Node y Java 17+, o CLI en PATH).

Si algo falla, `analyze` sale con código 6 y el motivo; nada se ha subido y lo escrito por `apply` queda en pie.

## Los tres comandos, uno por vía

Antes de cada comando, en el entorno: `SONAR_TOKEN` (del `.env` o de donde la persona lo guarde) y `SONAR_HOST_URL` con la URL que toque (`https://sonarcloud.io` en Cloud; la del Server en modo Server, que también se lee de `SONAR_HOST_URL` del `.env`). El token nunca va en el fichero ni en el chat.

- **Docker**: `docker run --rm -v "$PWD:/usr/src" -e SONAR_TOKEN -e SONAR_HOST_URL sonarsource/sonar-scanner-cli:11`
  Contenedor efímero: no instala nada. Desde la versión 10 la imagen corre con uid 1000; si el montaje da problemas de permiso, revisa los permisos de la carpeta del proyecto. En Windows, el montaje va con la ruta en formato `C:/...`.
- **npx**: `npx --yes @sonar/scan`
  Descarga el paquete npm en la caché de npx (no queda en el proyecto). Necesita Node y Java 17 o superior en la máquina.
- **CLI**: `sonar-scanner`
  Usa la CLI `sonar-scanner` ya instalada en PATH; no descarga nada.

`analyze` con `--via docker|npx|cli` lanza el comando que toque con esas variables ya en el entorno del scanner. Las tres vías corren en macOS y Linux; en Windows nativo, la vía npx necesita Git Bash o el símbolo del sistema con `npx.cmd`.

## Exclusiones: el scanner no respeta `.gitignore`

Lo que el scanner escanea, lo sube. Las exclusiones por defecto de la plantilla son `.env` y los directorios generados (`node_modules/`, `dist/`, `build/`, `coverage/`, `.next/`, `out/`):

```properties
sonar.exclusions=.env,node_modules/**,dist/**,build/**,coverage/**,.next/**,out/**
```

Antes de la primera instantánea, revisa esa lista y añade lo que tu proyecto genere (carpetas de build, artefactos, informes) sin quitar `.env`. Si el proyecto guarda secretos en otro fichero, añádelo también.

## El límite del plan Free de SonarCloud

La tabla oficial de comparación de planes atribuye el reporte del estado del gate en la PR (y el bloqueo del merge si falla) al plan Team y superiores; en Free, el análisis de PR solo corre si la rama base es la principal. El setup no falla por esto: la verificación real del CI es la primera pull request que se abra. La decoración de la PR depende del plan y de que el proyecto esté ligado al repositorio.
