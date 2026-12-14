import { basename } from "../lib/shell.mjs";

export const id = "R6";

const MESSAGE =
  "R6 · El orquestador no espera con órdenes vacías: `sleep`, `true`, `:` y `echo` no hacen nada útil mientras corre un subagente. Cierra el turno y espera el aviso del subagente.";

const EMPTY = new Set(["sleep", "true", ":", "echo"]);

// Solo en el chat principal (sin agent_type) y solo si la orden entera es una de estas.
export function check(call) {
  if (call.tool !== "Bash" || call.agentType || !call.commands.length) return null;
  const empty = call.commands.every(({ argv, redirect }) => !redirect && EMPTY.has(basename(argv[0])));
  return empty ? MESSAGE : null;
}
