import { basename, gitCall } from "../lib/shell.mjs";

export const id = "R5";

const MESSAGE =
  "R5 · El `.env` no se lee ni se sube: guarda el token y las claves. Los scripts leen el token solos. Nombra el fichero, nunca el valor.";

const READERS = new Set(["cat", "head", "tail", "less", "more", "grep", "egrep", "fgrep", "rg", "bat", "source", "."]);

// Solo el fichero que se llama exactamente `.env`, en cualquier carpeta: `.env.example` y parecidos se leen.
const isEnv = (path) => typeof path === "string" && basename(path) === ".env";

export function check(call) {
  if (["Read", "Edit", "MultiEdit", "Write"].includes(call.tool) && isEnv(call.input.file_path)) return MESSAGE;
  for (const { argv } of call.commands) {
    if (READERS.has(basename(argv[0])) && argv.slice(1).some(isEnv)) return MESSAGE;
    const git = gitCall(argv);
    if (git?.sub === "add" && git.args.some(isEnv)) return MESSAGE;
  }
  return null;
}
