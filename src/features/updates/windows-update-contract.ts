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

declare global {
  interface Window {
    ourHomeDesktop?: {
      updates?: WindowsUpdateBridge;
    };
  }
}

export function getWindowsUpdateBridge(): WindowsUpdateBridge | null {
  if (typeof window === "undefined") return null;
  return window.ourHomeDesktop?.updates ?? null;
}
