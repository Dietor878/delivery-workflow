import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const [number, commit] = process.argv.slice(2);

if (!/^[1-9][0-9]*$/.test(number ?? "") || !/^[0-9a-f]{40}$/.test(commit ?? "")) {
  console.error("Uso: node create-report-dir.mjs N COMMIT");
  process.exitCode = 1;
} else {
  // Cada ejecución recibe una carpeta exclusiva aunque revise el mismo commit.
  console.log(mkdtempSync(join(tmpdir(), `review-pr-${number}-${commit}-`)));
}
