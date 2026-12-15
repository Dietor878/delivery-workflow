import { test } from "node:test";
import assert from "node:assert/strict";
import { configuracionEjemplo } from "./fixtures/ejemplo.mjs";

test("la fixture de ejemplo trae el nombre esperado", () => {
  assert.equal(configuracionEjemplo.nombre, "ejemplo");
});
