import { afterEach, describe, expect, it } from "vitest";
import { formatStartupError } from "./main.js";

const originalPort = process.env.PORT;

afterEach(() => {
  if (originalPort === undefined) delete process.env.PORT;
  else process.env.PORT = originalPort;
});

describe("startup error messages", () => {
  it("reports the configured loopback port when it is already in use", () => {
    process.env.PORT = "49152";
    const error = Object.assign(new Error("occupied"), { code: "EADDRINUSE" });
    expect(formatStartupError(error)).toContain("49152");
  });

  it("falls back to the standard API port for an invalid environment value", () => {
    process.env.PORT = "0.0.0.0";
    const error = Object.assign(new Error("occupied"), { code: "EADDRINUSE" });
    expect(formatStartupError(error)).toContain("3031");
  });
});
