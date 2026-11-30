import type { UpdateInfo } from "velopack";

export function getAvailableVersion(info: UpdateInfo): string | null {
  const version = info.TargetFullRelease?.Version;
  return typeof version === "string" && version.trim().length > 0 ? version.trim() : null;
}
