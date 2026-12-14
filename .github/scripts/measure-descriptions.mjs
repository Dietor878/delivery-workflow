// Suma el largo de las descripciones del paquete, sin dependencias.
import { readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

export const DEFAULT_ROOT = resolve(fileURLToPath(new URL("../..", import.meta.url)));

function read(kind, root) {
  const base = join(root, ".apm", kind);
  return readdirSync(base)
    .filter((name) => kind !== "agents" || name.endsWith(".agent.md"))
    .map((name) => {
      const file = kind === "skills" ? join(base, name, "SKILL.md") : join(base, name);
      const text = readFileSync(file, "utf8");
      const description = text.match(/^description: "(.*)"$/m)?.[1];
      if (description === undefined) throw new Error(`Falta description entre comillas en ${file}`);
      return { name, chars: description.length, description };
    });
}

export function measure(root = DEFAULT_ROOT) {
  const skills = read("skills", root);
  const agents = read("agents", root);
  const total = (rows) => rows.reduce((sum, row) => sum + row.chars, 0);
  return { skills, agents, skillsChars: total(skills), agentsChars: total(agents), total: total(skills) + total(agents) };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const result = measure(resolve(process.argv[2] ?? DEFAULT_ROOT));
  for (const [kind, rows] of [["skills", result.skills], ["agents", result.agents]]) {
    console.log(`${kind}: ${rows.length} descripciones, ${kind === "skills" ? result.skillsChars : result.agentsChars} caracteres`);
    for (const row of rows) console.log(`${row.chars}\t${row.name}`);
  }
  console.log(`total: ${result.total} caracteres`);
}
