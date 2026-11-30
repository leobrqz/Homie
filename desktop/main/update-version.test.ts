import { describe, expect, it } from "vitest";
import type { UpdateInfo } from "velopack";
import { getAvailableVersion } from "./update-version.js";

const releaseFixture: UpdateInfo = {
  TargetFullRelease: {
    PackageId: "ourhome",
    Version: "0.1.5",
    Type: "Full",
    FileName: "ourhome-0.1.5-full.nupkg",
    SHA1: "sha1",
    SHA256: "sha256",
    Size: 1024,
    NotesMarkdown: "",
    NotesHtml: "",
  },
  DeltasToTarget: [],
  IsDowngrade: false,
};

describe("getAvailableVersion", () => {
  it("reads the PascalCase shape returned by Velopack", () => {
    expect(getAvailableVersion(releaseFixture)).toBe("0.1.5");
  });

  it("returns null when a malformed release has no usable version", () => {
    const malformed = {
      ...releaseFixture,
      TargetFullRelease: { ...releaseFixture.TargetFullRelease, Version: "   " },
    } as UpdateInfo;
    expect(getAvailableVersion(malformed)).toBeNull();
  });
});
