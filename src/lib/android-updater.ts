import { registerPlugin } from "@capacitor/core";

export type AndroidUpdateStatus = "available" | "up_to_date" | "signature_mismatch";
export type AndroidUpdateCheck = {
  status: AndroidUpdateStatus;
  currentVersion: string;
  currentVersionCode: number;
  latestVersion: string;
  latestVersionCode: number;
  downloaded: boolean;
  message: string;
};
export type AndroidDownloadProgress = { receivedBytes: number; totalBytes: number };
export type AndroidInstallResult = { status: "permission_required" | "installer_opened" };

type AndroidUpdatePlugin = {
  checkForUpdate(): Promise<AndroidUpdateCheck>;
  downloadUpdate(): Promise<AndroidUpdateCheck | { status: "cancelled" }>;
  cancelDownload(): Promise<void>;
  installUpdate(): Promise<AndroidInstallResult>;
  addListener(
    eventName: "downloadProgress",
    listener: (progress: AndroidDownloadProgress) => void,
  ): Promise<{ remove: () => Promise<void> }>;
};

export const androidUpdater = registerPlugin<AndroidUpdatePlugin>("OurHomeUpdate");
