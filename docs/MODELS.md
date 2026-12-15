# Modelos de los agentes

Cada agente puede ejecutarse con un modelo distinto: uno de mayor capacidad para el que redacta la especificación y uno ligero para el que lanza un script. Como cada persona dispone de una suscripción diferente, el paquete no incluye el modelo: se elige con `/configure-models` ([cómo llamar a una skill](../README.md#uso)). Elegir modelo es opcional. En opencode hay que ejecutarlo antes de usar el flujo, porque además quita `skills:` de los agentes ([opencode](#notas-por-herramienta)).

Funciona con los agentes compatibles que tengan carpeta de agentes en el proyecto.

## Cómo se usa

1. `apm install` (o `apm update`).
2. `/configure-models` (sin argumentos hace `detect`: no pregunta qué orden quieres): detecta los modelos disponibles, propone un modelo y un esfuerzo por agente indicando el motivo y solicita confirmación una sola vez: «¿Los aceptas? [Enter = sí | nombre del agente para cambiarlo]».
3. Para cambiar uno, indica el nombre del agente y el modelo (de la lista o escrito a mano). Enter equivale a no asignar modelo, de modo que el agente hereda el del chat.

Las elecciones se guardan en `.git/delivery-workflow-models.json`: son personales y git no las registra. Sin la skill, desde la raíz del proyecto (la carpeta es `.agents/skills` en opencode, Cursor y Codex, y `.claude/skills` en Claude Code):

```bash
node .agents/skills/configure-models/scripts/configure-models.mjs apply --set code-developer=NOMBRE   # inherit = sin modelo
node .agents/skills/configure-models/scripts/configure-models.mjs reset                                # elimina todo
```

## Niveles

Cada agente tiene asignado un nivel y cada herramienta selecciona, entre los modelos disponibles, el que corresponde. La configuración está en [agent-profiles.json](../.apm/skills/configure-models/assets/agent-profiles.json): para modificar el criterio, edita ese archivo (prevalece el primer patrón que coincide).

| Agente | Nivel | Por qué |
|---|---|---|
| `concept-developer` | pesado | Redacta la especificación y el plan: un error se propaga a todas las rondas posteriores. |
| `legal-advisor` | pesado | Responde las consultas legales con su fuente: una respuesta mal leída acaba como requisito en la especificación. |
| `pr-reviewer`, `pr-judge` | pesado | Revisan la pull request y deciden el resultado: un fallo que no ven puede llegar a fusionarse. |
| `pr-second-reviewer` | segunda opinión | Revisa la misma pull request con un modelo distinto del de `pr-reviewer`, que ve otros fallos. |
| `code-developer`, `code-tester`, `concept-tester` | estándar | Escriben código y pruebas y comparan la documentación con el código: un modelo insuficiente puede dar aprobaciones erróneas. |
| `repo-reader` | estándar | Lee y filtra el repositorio para la entrevista: con un modelo ligero, el resumen puede dejar fuera lo que importa y la entrevista pregunta lo que el repositorio ya responde. |

Los agentes `manage-issue`, `manage-pr`, `manage-branch` y `manage-commit` ya no existen: el orquestador lanza esas skills directamente, sin subagente. Si tu `configure-models` guardó modelos para ellos, se ignoran.

## Esfuerzo de razonamiento

Un modelo grande con el esfuerzo más alto es el más lento y el que más tokens gasta. Los proveedores lo desaconsejan como punto de partida: Anthropic dice que `max` «runs slower and costs more than at `xhigh`, often for only a small gain» ([Effort](https://platform.claude.com/docs/en/build-with-claude/effort)), OpenAI deja `medium` por defecto y `xhigh` solo si tus evaluaciones lo justifican ([Reasoning models](https://developers.openai.com/api/docs/guides/reasoning.md)) y Google avisa de que `xhigh` «increases latency and token use and can cause overthinking» ([Gemini thinking](https://aistudio.google.com/docs/thinking?generate-content=true)).

Por eso cada nivel lleva un esfuerzo, y ninguno `xhigh` ni `max`. Está en `efforts.levels` de [agent-profiles.json](../.apm/skills/configure-models/assets/agent-profiles.json), la única fuente: para cambiarlo, edita ese archivo y repite `apply`.

| Nivel | Esfuerzo | Por qué |
|---|---|---|
| pesado | `high` | Razona a fondo, sin pagar el coste de `xhigh`. |
| segunda opinión | `high` | Razona como el primer revisor, con otro modelo. |
| estándar | `medium` | Equilibrio entre calidad, tokens y tiempo. |
| ligero | `low` | Tareas acotadas: razonar más solo añade espera. |

| Herramienta | Esfuerzo en el archivo del agente |
|---|---|
| Claude Code | `effort:` ([Subagents](https://code.claude.com/docs/en/sub-agents)): `low`, `medium`, `high`, `xhigh` o `max`, según el modelo. |
| Codex | `model_reasoning_effort`, clave de primer nivel del `.toml` ([Subagents](https://developers.openai.com/codex/subagents)). |
| opencode | No se escribe: solo admite el esfuerzo como sufijo del modelo (`modelo#variante`) y acepta una variante que no existe sin avisar. |
| Cursor | No se escribe: el esfuerzo va en el nombre del modelo, no en un campo del agente. Elígelo con `--set`. |

- `detect` enseña el esfuerzo y su motivo de cada agente. `apply` lo escribe junto al modelo y `reset` lo quita. Un agente sin modelo (hereda el del chat) no lleva esfuerzo.
- El esfuerzo no se guarda en `.git/delivery-workflow-models.json`: sale siempre del perfil.
- Bajar el esfuerzo reduce el razonamiento, pero en Opus 5 y Fable 5.2 no acorta la respuesta visible ([Prompting Opus 5](https://platform.claude.com/docs/en/build-with-claude/prompt-engineering/prompting-claude-opus-5)).
- Ninguna de las dos documentaciones dice qué pasa con un nivel que el modelo no admite. Con Claude Code 2.1.332, `effort:` se acepta sin error aunque el valor esté inventado (`bogus`) o el modelo sea Haiku con `xhigh`, y la salida no deja ver si se aplicó: una errata en el perfil no avisa, y por eso un test comprueba que los niveles por defecto sean `low`, `medium` o `high`. Codex no se probó, porque no estaba instalado.

## A dónde van los datos: la base de transferencia

Cuando un agente trabaja, manda texto de tu proyecto (código, issues, a veces nombres o correos) a los servidores de una empresa, que lo procesa y devuelve la respuesta. Ese texto puede llevar datos personales, y el RGPD dice a dónde pueden viajar ([capítulo V](https://eur-lex.europa.eu/eli/reg/2016/679/oj), artículos 44 a 49; CELEX `32016R0679`).

Lo que importa es el **proveedor**, no el modelo: la empresa en cuyos servidores se ejecuta y que recibe el texto. La misma familia de modelos se puede usar a través de proveedores distintos, con bases distintas. En opencode el proveedor es el prefijo del modelo (`proveedor/modelo`). En Claude Code, Codex y Cursor es la empresa de la herramienta: los fabricantes de los modelos son sus subencargados, que ella publica.

### La regla

Los datos personales pueden ir:

1. a la UE/EEE, sin transferencia (art. 44);
2. a un país con decisión de adecuación de la Comisión (art. 45). En EE. UU., solo a organizaciones de la lista del Marco de Privacidad de Datos, que es la que nombra la decisión;
3. a otro sitio con cláusulas contractuales tipo (art. 46, Decisión de Ejecución 2021/914, CELEX `32021D0914`).

La lista de países con decisión no se copia aquí: la mantiene la Comisión y `/configure-models` la lee en EUR-Lex cuando hace falta (las relaciones `basis_for` del RGPD y las de la Directiva 95/46, CELEX `31995L0046`, cuyas decisiones siguen valiendo por el art. 45.9). El criterio no nombra países ni modelos.

### Cómo se aplica al elegir modelos

- La base se declara por proveedor, con `apply --basis BASE --source URL` (en opencode, con `--provider`). Las bases son `eee`, `adecuacion`, `clausulas` y `ninguna`: salen de los artículos de arriba y están en `transfers.bases` de [agent-profiles.json](../.apm/skills/configure-models/assets/agent-profiles.json), la única fuente. `--source` es la URL del documento del proveedor que dice dónde procesa los datos: su contrato de tratamiento, su política o su lista de subencargados.
- Se guarda con la fecha en `.git/delivery-workflow-models.json`, junto al proveedor. Si alguien pregunta «¿por qué usáis este modelo?», se enseña la ley, la fuente del proveedor y la fecha. `reset` quita los modelos y conserva las bases.
- `detect` devuelve `transfer`: el proveedor, su base (o `null`) y las bases posibles. Sin base, `notes` dice «Falta la base de transferencia», `check-status` lo lista y el script no aplica ningún modelo de ese proveedor: los agentes heredan el del chat hasta que se declare.
- Los modelos guardados de un proveedor sin base se conservan en el fichero, también los escritos a mano, y `apply --basis` los aplica. Mientras tanto, `check-status` da esos agentes por al día y pide declarar la base.
- Con `ninguna`, el script no propone ni aplica ningún modelo de ese proveedor, y `--set` con uno de ellos falla. Lo guardado de ese proveedor se sustituye. La skill propone otro proveedor y decide la persona.

Cuando el proveedor es nuevo o cambia, la skill busca ella misma dónde procesa los datos, lo cruza con la regla leída en EUR-Lex y propone la base con su fuente. La persona solo confirma. Si la skill no encuentra la fuente, no declara base y no se aplican modelos de ese proveedor.

## El modelo del orquestador

El orquestador no es un agente con fichero propio: es la sesión donde llamas a `/delivery-workflow`. Necesita un modelo rápido:

- No escribe código: lanza scripts, rellena plantillas y decide el paso siguiente.
- Cada paso relee el chat entero. En sesiones reales, un modelo lento tardaba 8–9 segundos por paso vacío frente a 4 de uno rápido, con el mismo contexto.
- Lo pesado (la spec, el código, la revisión) lo hacen los subagentes con su propio modelo.

**En Claude Code, `/configure-models` también fija el modelo del orquestador.** Lo propone en la misma tabla que los agentes, como fila «orquestador», y la persona lo acepta, lo cambia o lo deja en `heredar` (`--set delivery-workflow=MODELO|inherit`); lo que elige se guarda. Escribe `model` y `effort` en `.claude/skills/delivery-workflow/SKILL.md`, con el nivel y el esfuerzo de `skills` en [agent-profiles.json](../.apm/skills/configure-models/assets/agent-profiles.json): hoy `sonnet` con esfuerzo `low`. Claude Code usa ese modelo en el turno que empieza con `/delivery-workflow` escrito por la persona; si Claude abre la skill por su cuenta, la sesión sigue con el modelo del chat. El esfuerzo vale para el turno en curso.

Un subagente sin modelo hereda el de la sesión, y la skill cambia el de la sesión. Por eso el orquestador solo lleva modelo cuando todos los agentes llevan el suyo: si uno hereda (sin modelos detectados, sin base de transferencia o con `--set agente=inherit`), `apply` quita el modelo de la skill y las notas lo dicen. `reset` también lo quita. Un `model` o `effort` escrito a mano en el frontmatter de esa skill se sustituye en cada `apply`, igual que en los agentes: para cambiarlo, edita `skills` en `agent-profiles.json`.

**En opencode, Cursor y Codex** `/configure-models` fija el modelo de los agentes y propone el del orquestador en la misma tabla, pero no lo escribe: elígelo tú en el chat.

## Dos modelos para revisar pull requests

La [revisión](REVIEW-PR.md) usa dos modelos distintos. Dos versiones de un mismo modelo, como `composer-2.5` y `composer-2.5-fast` o `gpt-5` y `gpt-5-high`, no cuentan como distintos. En **Cursor**, «distinto» es por **familia** (`composer`, `grok` —incluido `cursor-grok`—, `claude`, `gpt`): `opus` y `sonnet` no bastan para la doble revisión. La propuesta da a `pr-second-reviewer` un modelo diferente del que lleva `pr-reviewer`; si la herramienta no ofrece otro que encaje, lo deja sin modelo y las notas lo dicen. Puedes asignarlo a mano. Para ver qué llevan ahora los agentes de una herramienta, sin escribir nada:

```bash
node .agents/skills/configure-models/scripts/configure-models.mjs review-models --target codex
```

## Después de `apm install` o `apm update`

`apm install` elimina la línea `model` de los agentes sin avisar, y en opencode `apm install` y `apm update` reponen además `skills:`. La eliminación de `model` está verificada con `apm` 0.35.0 en Claude Code, Cursor y Codex. Por ello:

- `check-status` muestra `Modelos: desincronizado (opencode 0/9)`; si ningún agente lleva modelo, muestra `configurado, pero ningún agente lleva modelo`.
- Si los agentes de opencode llevan `skills:`, `check-status` lo dice y pide ejecutar `/configure-models`.
- `/configure-models` parte de lo guardado: con Enter (o `--yes`) se restaura. Sin la skill, `apply` sin argumentos lo hace sin preguntar. Un valor guardado se considera válido si el modelo sigue en la lista actual, si no se pudo leer la lista o si se escribió a mano (en este último caso se emite un aviso, pero se conserva). Si no había nada que proponer (herramienta no disponible, lista vacía), no se guarda nada y el siguiente `apply` vuelve a proponer. Solo `--set agente=inherit` registra «heredar».
- `apm audit` marcará esos agentes como modificados. Es el comportamiento esperado.

**Automatización (opt-in):** `/setup-auto-configure-models` escribe en el `apm.yml` del proyecto entradas `lifecycle` para `post-install` y `post-update` que ejecutan `post-apm-apply.mjs` (equivalente a `configure-models.mjs apply`). Tras el primer `/configure-models`, ejecuta `apm lifecycle trust` en la raíz para autorizar esos scripts en tu máquina. Sin confianza, APM omite el bloque. El paquete no ejecuta `apm lifecycle trust` por ti.

## Por qué no se suben a git

El modelo depende de la suscripción de cada persona: si se versionara, quien no lo tuviera recibiría un agente inoperativo. Por ello los agentes del paquete se tratan como resultado de la instalación y la línea `model` se deja fuera de los commits. Gestionar el `.gitignore` queda fuera del alcance de `/configure-models`.

## Notas por herramienta

Cada comando externo tiene un límite de 10 s, salvo `opencode models`, con 30 s porque la primera llamada puede descargar el catálogo: si no responde (por ejemplo, por falta de sesión iniciada), el resultado es «desconocido» y los agentes heredan el modelo del chat.

**opencode** (verificado con 1.19.6 y 2.4.2, con un modelo simulado)
- Lista de modelos: `opencode models`, lanzado en la raíz del proyecto. Si `opencode` no está en el PATH, en macOS se usa el comando que trae la app de escritorio (`OpenCode.app`).
- Los modelos van como `proveedor/modelo`, y así se escriben en `--set`, en `--models` y en la línea `model:` del agente.
- Con varios proveedores no hay propuesta hasta elegir uno: la skill lo pregunta y lo pasa con `--provider nombre`, que se guarda con las elecciones. Sin proveedor elegido, `--yes` deja que los agentes hereden el modelo del chat. La lista incluye los modelos gratuitos del proveedor `opencode` aunque no tenga credenciales.
- `apply` quita `skills:` de los agentes del paquete en `.opencode/agents/`, haya o no modelos que escribir. opencode no precarga esas skills y envía el campo al proveedor del modelo en las peticiones `openai-compatible`; cada agente carga las skills que su texto nombra. `reset` no lo repone.
- Tras `apply`, `check-status` dice «configurado» aunque ningún agente lleve modelo.
- Un nombre desconocido **falla** al llamar al agente.

**Cursor** (verificado con `cursor-agent` 2026.11.11, plan Plus)
- Lista de modelos: `cursor-agent --list-models` y, si falla, `cursor-agent models`. No se ejecuta `agent`, por ser un nombre demasiado genérico. Sin la CLI no hay lista: se facilita con `--models id1,id2,...` (por ejemplo, la que conoce la sesión de Cursor para subagentes) y la propuesta por nivel funciona igual, o el modelo se indica manualmente con `--set`.
- El nombre exacto que figura en la lista es válido en el frontmatter (`grok-4.7-medium` se ejecutó con ese modelo). Un nombre desconocido **no genera error**: el agente usa el modelo del chat y solo se deja una nota en el resultado.
- La lista incluye modelos que el plan no permite (`grok-4.7-low` y `grok-4.7-high` fallaron como subagente). La propuesta prioriza `grok-*` y `cursor-grok-*` por esfuerzo (high/medium/low); `composer` queda al final de cada nivel, como reserva nativa. `claude-*` y `gpt-5*` van antes que composer en pesado y estándar. Los patrones van por familia y sin versiones fijas. Si uno falla, se cambia con `--set`. Un administrador Enterprise puede restringir más modelos.
- Un `cursor-agent` de 2025 interpreta `models` como una instrucción al agente. Por ello se ejecuta después de `--list-models`, en una carpeta temporal vacía, con un límite de 10 s, y solo se acepta una salida que empiece por «Available models».
- Hay informes de que el IDE ignora `model` en determinados casos. Solo se verificó la CLI; en el IDE conviene comprobar qué modelo usó el subagente.
- Para comprobar un agente: `cursor-agent -p --trust --output-format stream-json "Usa el subagente X"` y revisar `model` en la llamada `taskToolCall`.

**Claude Code** (verificado con 2.1.322, plan Pro)
- No existe un comando que liste los modelos. Se ofrecen los alias `opus`, `sonnet` y `haiku` si `claude auth status` muestra una sesión activa, limitados por `availableModels` de los ajustes de usuario, proyecto y local cuando estén definidos (Claude Code combina esas listas; la lista gestionada por el administrador **no se lee**). Un nombre completo (`claude-opus-…`) escrito a mano se conserva en los `apply` posteriores, con un aviso si no figura en la lista. **No se filtra por plan** (solo se verificó Pro): la propuesta muestra el plan detectado y, si no incluye `opus`, puede cambiarse con `--set concept-developer=sonnet`.
- Los alias son válidos en el frontmatter: el resultado de `claude -p --output-format stream-json --verbose` incluye en `modelUsage` los modelos utilizados.
- Un nombre desconocido **sí falla** (error 404 al invocar al agente).
- `CLAUDE_CODE_SUBAGENT_MODEL=sonnet` **no sobrescribió** `model: opus` del frontmatter en esa versión.

**Codex** (**no verificado con un Codex real**: no estaba instalado)
- Lista de modelos: `codex debug models` y, si falla, `~/.codex/models_cache.json` (o `$CODEX_HOME`). El lector acepta una lista o un objeto con `models` y reconoce `slug`, `id` o `model`. Los fixtures de las pruebas son manuales y los patrones de nivel (`gpt-N-codex`, `…-mini`) son una hipótesis. Se recomienda revisar la propuesta antes de aceptarla.
- Se escribe `model = "…"` en `.codex/agents/<agente>.toml`, a continuación de `name`. Según su documentación, es la clave que Codex lee como modelo del agente; no se ha comprobado.
