import { describe, expect, it } from "vitest";
import { optionalPackageDisposition, supportsTarget } from "../scripts/windows-runtime-prune.mjs";

describe("Windows runtime dependency platform pruning", () => {
  it("honors positive and negated npm OS/CPU lists", () => {
    expect(supportsTarget(["win32", "linux"], "win32")).toBe(true);
    expect(supportsTarget(["linux", "darwin"], "win32")).toBe(false);
    expect(supportsTarget(["!win32"], "win32")).toBe(false);
    expect(supportsTarget(["x64", "arm64"], "x64")).toBe(true);
    expect(supportsTarget(["!arm64"], "x64")).toBe(true);
    expect(supportsTarget(["!x64"], "x64")).toBe(false);
  });

  it("skips absent and cross-platform optional native packages", () => {
    expect(optionalPackageDisposition(null, ["win32"], ["x64"])).toBe("skip");
    expect(optionalPackageDisposition("node_modules/native", ["linux"], ["x64"])).toBe("skip");
    expect(optionalPackageDisposition("node_modules/native", ["win32"], ["arm64"])).toBe("skip");
    expect(optionalPackageDisposition("node_modules/native", ["win32"], ["x64"])).toBe("include");
  });
});
