import { androidUpdater, type AndroidUpdateCheck } from "../../lib/android-updater";
import { localizedErrorMessage } from "../../i18n/errors";

export type UpdateSnapshot =
  | { state: "idle" }
  | { state: "checking"; result?: AndroidUpdateCheck }
  | { state: "error"; message: string; errorCode?: string; checkedAt: number; result?: AndroidUpdateCheck }
  | { state: "result"; result: AndroidUpdateCheck; checkedAt: number };

const SNAPSHOT_KEY = "ourhome.androidUpdates.snapshot.v1";
const CHECKED_AT_KEY = "ourhome.androidUpdates.checkedAt.v1";
const AUTO_CHECK_KEY = "ourhome.androidUpdates.autoCheck.v1";
const REFRESH_MS = 12 * 60 * 60 * 1000;
const listeners = new Set<() => void>();

function readCachedSnapshot(): UpdateSnapshot {
  try {
    const parsed = JSON.parse(localStorage.getItem(SNAPSHOT_KEY) ?? "null") as UpdateSnapshot | null;
    if (parsed && (parsed.state === "result" || parsed.state === "error")) return parsed;
  } catch { /* A bad or old cache is ignored. */ }
  return { state: "idle" };
}

let snapshot: UpdateSnapshot = typeof localStorage === "undefined" ? { state: "idle" } : readCachedSnapshot();
let inFlight: Promise<UpdateSnapshot> | null = null;

function publish(next: UpdateSnapshot, cache = false): void {
  snapshot = next;
  if (cache && typeof localStorage !== "undefined") {
    localStorage.setItem(SNAPSHOT_KEY, JSON.stringify(next));
    if (next.state === "result") localStorage.setItem(CHECKED_AT_KEY, String(next.checkedAt));
    if (next.state === "error") localStorage.removeItem(CHECKED_AT_KEY);
  }
  listeners.forEach((listener) => listener());
}

export function subscribeUpdateSnapshot(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function getUpdateSnapshot(): UpdateSnapshot { return snapshot; }

export function isAutomaticUpdateCheckEnabled(): boolean {
  if (typeof localStorage === "undefined") return true;
  const saved = localStorage.getItem(AUTO_CHECK_KEY);
  return saved === null || saved === "true";
}

export function setAutomaticUpdateCheckEnabled(enabled: boolean): void {
  if (typeof localStorage !== "undefined") localStorage.setItem(AUTO_CHECK_KEY, String(enabled));
  window.dispatchEvent(new Event("ourhome-android-update-setting"));
}

export async function checkAndroidUpdate(force: boolean): Promise<UpdateSnapshot> {
  if (inFlight) return inFlight;
  if (!force && !isAutomaticUpdateCheckEnabled()) return snapshot;
  const lastCheck = typeof localStorage === "undefined" ? 0 : Number(localStorage.getItem(CHECKED_AT_KEY) ?? 0);
  if (!force && Date.now() - lastCheck < REFRESH_MS) return snapshot;

  const previousResult = snapshot.state === "result" ? snapshot.result : snapshot.state === "checking" || snapshot.state === "error" ? snapshot.result : undefined;
  publish(previousResult ? { state: "checking", result: previousResult } : { state: "checking" });
  inFlight = androidUpdater.checkForUpdate().then((result) => {
    const next: UpdateSnapshot = { state: "result", result, checkedAt: Date.now() };
    publish(next, true);
    return next;
  }).catch((error: unknown) => {
    const next: UpdateSnapshot = {
      state: "error",
      message: localizedErrorMessage(error),
      ...(typeof (error as { code?: unknown } | null)?.code === "string"
        ? { errorCode: (error as { code: string }).code }
        : {}),
      checkedAt: Date.now(),
      ...(previousResult ? { result: previousResult } : {}),
    };
    publish(next, true);
    return next;
  }).finally(() => { inFlight = null; });
  return inFlight;
}

export function publishUpdateResult(result: AndroidUpdateCheck): void {
  const next: UpdateSnapshot = { state: "result", result, checkedAt: Date.now() };
  publish(next, true);
}

export function resetUpdateSnapshotForTests(): void {
  inFlight = null;
  snapshot = { state: "idle" };
  listeners.forEach((listener) => listener());
}
