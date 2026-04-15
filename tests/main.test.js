import test from "node:test";
import assert from "node:assert/strict";
import { main } from "../src/main.js";

test("main runs without throwing", () => {
  assert.doesNotThrow(() => main());
});
