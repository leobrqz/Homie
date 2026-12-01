export type WindowsUpdateStatus =
  | "idle"
  | "checking"
  | "upToDate"
  | "available"
  | "downloading"
  | "downloaded"
  | "applying"
  | "error";

export interface WindowsUpdateProgress {
  percent: number;
  transferredBytes: number | null;
  totalBytes: number | null;
}

export interface WindowsUpdateSnapshot {
  status: WindowsUpdateStatus;
  currentVersion: string;
  availableVersion: string | null;
  progress: WindowsUpdateProgress | null;
  error: string | null;
}

export interface WindowsUpdateBridge {
  getState(): Promise<WindowsUpdateSnapshot>;
  check(): Promise<WindowsUpdateSnapshot>;
  download(): Promise<WindowsUpdateSnapshot>;
  installAndRestart(): Promise<void>;
  subscribe(listener: (snapshot: WindowsUpdateSnapshot) => void): () => void;
}

const ROUTE = "/api/desktop/update";
const ACTION_HEADER = "X-OurHome-Desktop-Action";
const POLL_INTERVAL_MS = 650;
let browserBridge: WindowsUpdateBridge | null = null;

export function getWindowsUpdateBridge(): WindowsUpdateBridge | null {
  const currentWindow = (globalThis as typeof globalThis & {
    window?: { location: { protocol: string; hostname: string } };
  }).window;
  const development = (import.meta as ImportMeta & { env?: { DEV?: boolean } }).env?.DEV === true;
  if (!currentWindow || development) return null;
  if (currentWindow.location.protocol !== "http:" || !isLoopback(currentWindow.location.hostname)) return null;
  browserBridge ??= createWindowsUpdateBridge();
  return browserBridge;
}

export function createWindowsUpdateBridge(): WindowsUpdateBridge {
  const listeners = new Set<(snapshot: WindowsUpdateSnapshot) => void>();
  let interval: ReturnType<typeof setInterval> | undefined;
  let pollInProgress = false;

  const request = async (path: string, method: "GET" | "POST" = "GET") => {
    const response = await fetch(`${ROUTE}${path}`, {
      method,
      credentials: "same-origin",
      headers: {
        [ACTION_HEADER]: "1",
        ...(method === "POST" ? { "Content-Type": "application/json" } : {}),
      },
      ...(method === "POST" ? { body: "{}" } : {}),
    });
    if (!response.ok) {
      let message = `HTTP ${response.status}`;
      try {
        const payload = await response.json() as { error?: { message?: unknown } };
        if (typeof payload.error?.message === "string") message = payload.error.message;
      } catch { /* Keep the HTTP status as the actionable fallback. */ }
      throw new Error(message);
    }
    return response.json() as Promise<WindowsUpdateSnapshot>;
  };

  const poll = async () => {
    if (pollInProgress || listeners.size === 0) return;
    pollInProgress = true;
    try {
      const snapshot = await request("/state", "POST");
      for (const listener of listeners) listener(snapshot);
    } catch {
      // A restart can close the API while an apply operation is underway.
    } finally {
      pollInProgress = false;
    }
  };

  return {
    getState: () => request("/state", "POST"),
    check: () => request("/check", "POST"),
    download: () => request("/download", "POST"),
    async installAndRestart() {
      await request("/apply", "POST");
    },
    subscribe(listener) {
      listeners.add(listener);
      if (!interval) interval = setInterval(() => void poll(), POLL_INTERVAL_MS);
      void poll();
      return () => {
        listeners.delete(listener);
        if (listeners.size === 0 && interval) {
          clearInterval(interval);
          interval = undefined;
        }
      };
    },
  };
}

function isLoopback(hostname: string): boolean {
  return hostname === "127.0.0.1";
}
