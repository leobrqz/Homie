import { existsSync, readdirSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { migrationsDirectory } from "./db.js";

describe("packaged migration lookup", () => {
  it("resolves SQL migrations relative to the server module instead of the working directory", () => {
    expect(existsSync(migrationsDirectory)).toBe(true);
    expect(readdirSync(migrationsDirectory).some((file) => /^\d+_.*\.sql$/.test(file))).toBe(true);
  });
});
