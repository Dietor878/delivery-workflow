// Rondas de código por capa, con code-tester una sola vez en la ronda de la última task de código.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const read = (path) => readFileSync(join(root, path), "utf8");
const rounds = () =>
  read(".apm/skills/delivery-workflow/SKILL.md").split("2. **Rondas de código:**")[1]?.split("3. **Cierre del bloque:**")[0] ?? "";
const subStep = (text, n) => text.split(`   ${n}. `)[1]?.split(`   ${n + 1}. `)[0] ?? "";

test("code_tester_entra_solo_en_la_ronda_de_la_ultima_task", () => {
  const steps = rounds();
  assert.match(steps, /`code-tester` entra solo en la ronda de la última task de `code-developer` y prueba todas las rondas juntas/);
  assert.match(subStep(steps, 2), /no queda ninguna de `code-developer` sin marcar, lanza un `code-tester` nuevo \(`--section spec,plan` sin `--round`/);
  assert.match(subStep(steps, 2), /Si queda alguna, la ronda no lleva `code-tester`/);
  assert.match(subStep(steps, 4), /la ronda no lo lleva y `code-developer` deja pasar sus comprobaciones/);
  assert.match(subStep(steps, 5), /la ronda no lo lleva y `code-developer` no deja pasar sus comprobaciones/);

  const codeTester = read(".apm/agents/code-tester.agent.md");
  assert.match(codeTester, /\*\*Cuándo actuar:\*\* En la ronda de la última task de `code-developer`/);
  assert.doesNotMatch(codeTester, /--round R --audience tests/);
  assert.match(read(".apm/skills/issue-spec/assets/tasks.md"), /code-tester entra solo en la ronda de la última task de código/);
});

test("rondas_de_codigo_siguen_por_capa", () => {
  assert.match(read(".apm/agents/concept-developer.agent.md"), /rondas cohesivas por capa arquitectónica o módulo \(objetivo orientativo de 2 a 4 rondas de código por issue\)/);
  // Escenario 1: entre rondas, code-developer se lanza o se continúa según la regla de sesión.
  assert.match(subStep(rounds(), 1), /lo lanza o continúa según «Qué subagente» con la primera \(`--section spec,plan --task TASK-NN --round R`\)/);
  assert.match(
    read(".apm/skills/delivery-workflow/SKILL.md"),
    /`code-developer`, `concept-developer`, `concept-tester` y `repo-reader` se continúan si la herramienta lo permite \(`references\/tool-paths\.md`\)/,
  );
  // Escenario 4: code-tester entra siempre nuevo, aunque code-developer se continúe.
  assert.match(subStep(rounds(), 2), /lanza un `code-tester` nuevo/);
});
