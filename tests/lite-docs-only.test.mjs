// Ciclo lite solo de documentación: la comprobación es de concept-tester, sin suite de código.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const read = (path) => readFileSync(join(root, path), "utf8");

// Sección «Ciclo lite» de references/flows.md, hasta la sección siguiente.
const lite = () =>
  read(".apm/skills/delivery-workflow/references/flows.md").split("\n## Ciclo lite")[1]?.split(/\n## /)[0] ?? "";
const step = (text, n) => text.split(`\n${n}. `)[1]?.split(`\n${n + 1}. `)[0] ?? "";

test("cambio_solo_de_documentacion_lo_comprueba_concept_tester", () => {
  const s1 = step(lite(), 1);
  assert.ok(s1, "Ciclo lite debe tener el paso 1");
  assert.match(s1, /La de comprobación es de `code-tester`, salvo si el cambio solo toca ficheros `\.md`/);
  assert.match(s1, /`git grep -l` con el nombre de cada uno no encuentra nada en los tests del proyecto/);
  assert.match(s1, /entonces es de `concept-tester`/);
  assert.match(step(lite(), 2), /un agente nuevo para la de comprobación/);
  assert.doesNotMatch(step(lite(), 2), /un `code-tester` nuevo/);
  // La plantilla y el agente lo dicen.
  assert.match(read(".apm/skills/issue-spec/assets/spec-lite.md"), /`concept-tester` si el cambio solo toca ficheros \.md que ningún test nombra/);
  assert.match(read(".apm/agents/concept-tester.agent.md"), /En el ciclo lite, también en la ronda de un cambio que solo toca documentación/);
});

test("observaciones_se_corrigen_una_vez_sin_cierre_aparte", () => {
  const s2 = step(lite(), 2);
  assert.match(s2, /\*\*Comprobación de `concept-tester`:\*\*/);
  assert.match(s2, /`concept-developer` las corrige una sola vez, `concept-tester` revisa solo lo cambiado/);
  assert.match(s2, /No hay otro cierre/);
  // El cierre aparte queda para la comprobación de code-tester.
  assert.match(step(lite(), 3), /Con la comprobación de `code-tester`, si su reporte anota documentación desfasada/);
});
