import { useTranslation } from "react-i18next";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { AlertCircle, CheckCircle2, Download, RefreshCw, ShieldCheck } from "lucide-react";
import { Button } from "../../components/ui/Button";
import { localizedErrorMessage } from "../../i18n/errors";
import { tr } from "../../i18n";
import { androidUpdater, type AndroidDownloadProgress } from "../../lib/android-updater";
import {
  checkAndroidUpdate,
  getUpdateSnapshot,
  isAutomaticUpdateCheckEnabled,
  publishUpdateResult,
  setAutomaticUpdateCheckEnabled,
  subscribeUpdateSnapshot,
} from "./android-update-store";
import "./android-update.css";

export function AndroidUpdateCard() {
  useTranslation();
  const snapshot = useSyncExternalStore(subscribeUpdateSnapshot, getUpdateSnapshot, getUpdateSnapshot);
  const [automatic, setAutomatic] = useState(isAutomaticUpdateCheckEnabled);
  const [downloading, setDownloading] = useState(false);
  const [progress, setProgress] = useState<AndroidDownloadProgress | null>(null);
  const [downloadCancelled, setDownloadCancelled] = useState(false);
  const [installState, setInstallState] = useState<"permission" | "opened" | null>(null);
  const [operationError, setOperationError] = useState("");
  const [progressAnnouncement, setProgressAnnouncement] = useState("");
  const announcedProgress = useRef(0);

  useEffect(() => {
    let listener: { remove: () => Promise<void> } | undefined;
    let active = true;
    void androidUpdater.addListener("downloadProgress", (next) => {
      setProgress(next);
      if (next.totalBytes > 0) {
        const milestone = Math.floor((next.receivedBytes / next.totalBytes) * 4) * 25;
        if (milestone >= 25 && milestone > announcedProgress.current) {
          announcedProgress.current = milestone;
          setProgressAnnouncement(`${tr("android.downloadStarted", "updates")} ${Math.min(100, milestone)}%`);
        }
      }
    }).then((handle) => {
      if (active) listener = handle;
      else void handle.remove();
    });
    const syncSetting = () => setAutomatic(isAutomaticUpdateCheckEnabled());
    window.addEventListener("ourhome-android-update-setting", syncSetting);
    return () => {
      active = false;
      void listener?.remove();
      window.removeEventListener("ourhome-android-update-setting", syncSetting);
    };
  }, []);

  const check = () => {
    setOperationError("");
    setInstallState(null);
    setDownloadCancelled(false);
    void checkAndroidUpdate(true);
  };

  const download = async () => {
    setDownloading(true);
    setProgress({ receivedBytes: 0, totalBytes: 0 });
    setProgressAnnouncement(tr("android.downloadStarted", "updates"));
    announcedProgress.current = 0;
    setOperationError("");
    setDownloadCancelled(false);
    setInstallState(null);
    try {
      const result = await androidUpdater.downloadUpdate();
      if (result.status === "cancelled") {
        setDownloadCancelled(true);
        setProgress(null);
        setProgressAnnouncement("");
      } else {
        publishUpdateResult(result);
        setProgress(null);
        setProgressAnnouncement(tr("android.downloadComplete", "updates"));
      }
    } catch (error) {
      setOperationError(localizedErrorMessage(error));
      setProgress(null);
      setProgressAnnouncement("");
    } finally {
      setDownloading(false);
    }
  };

  const install = async () => {
    setInstallState(null);
    setOperationError("");
    try {
      const result = await androidUpdater.installUpdate();
      setInstallState(result.status === "permission_required" ? "permission" : "opened");
    } catch (error) {
      setOperationError(localizedErrorMessage(error));
    }
  };

  const result = snapshot.state === "result" ? snapshot.result
    : snapshot.state === "checking" || snapshot.state === "error" ? snapshot.result ?? null : null;
  const percent = progress && progress.totalBytes > 0
    ? Math.min(100, Math.floor((progress.receivedBytes / progress.totalBytes) * 100))
    : 0;

  return (
    <div className="android-update">
      <div className="section-heading">
        <div>
          <h2>{tr("android.panelTitle", "updates")}</h2>
          <p>{tr("updates.view.published.stable.versions.verification.uses.the.internet.and.does", "updates")}</p>
        </div>
      </div>

      <section className="android-update__card" aria-label={tr("updates.app.updates", "updates")}>
        <div className="android-update__status">
          <span className={`android-update__icon${result?.status === "available" ? " is-available" : ""}`}>
            {result?.status === "available" ? <Download size={18} /> : result?.status === "signature_mismatch" || snapshot.state === "error" ? <AlertCircle size={18} /> : <ShieldCheck size={18} />}
          </span>
          <div>
            <strong>{result?.status === "available" ? tr("android.availableTitle", "updates", { version: result.latestVersion }) : result?.status === "signature_mismatch" ? tr("android.signatureTitle", "updates") : result?.status === "up_to_date" ? tr("android.upToDateTitle", "updates") : snapshot.state === "error" && !result ? tr("android.checkErrorTitle", "updates") : snapshot.state === "checking" ? tr("android.checkingTitle", "updates") : tr("android.idleTitle", "updates")}</strong>
            <p>{result?.status === "available" ? tr("android.availableMessage", "updates") : result?.status === "signature_mismatch" ? tr("android.signatureMessage", "updates") : result?.status === "up_to_date" ? tr("android.upToDateMessage", "updates") : snapshot.state === "error" ? localizedErrorMessage({ code: snapshot.errorCode }) : snapshot.state === "checking" ? tr("android.checkingMessage", "updates") : tr("android.idleMessage", "updates")}</p>
          </div>
        </div>

        {snapshot.state === "error" && result && <p className="form-error" role="alert">{localizedErrorMessage({ code: snapshot.errorCode })}</p>}

        {result && <p className="android-update__versions">{tr("updates.installed", "updates")} {result.currentVersion} {tr("updates.latest", "updates")} {result.latestVersion}</p>}

        {downloading && <div className="android-update__progress">
          <div><span>{tr("updates.downloading.update", "updates")}</span><span aria-hidden="true">{progress?.totalBytes ? `${percent}%` : tr("android.downloadStarting", "updates")}</span></div>
          <progress aria-label={tr("updates.update.download.progress", "updates")} max={100} value={percent} />
          <Button variant="quiet" onClick={() => void androidUpdater.cancelDownload()}>{tr("updates.cancel.download", "updates")}</Button>
        </div>}

        <span className="sr-only" aria-live="polite" aria-atomic="true">{progressAnnouncement}</span>
        {operationError && <p className="form-error" role="alert">{operationError}</p>}
        {downloadCancelled && <p className="android-update__note" role="status">{tr("updates.download.canceled.no.partial.files.will.be.installed", "updates")}</p>}
        {installState === "permission" && <p className="android-update__note" role="status">{tr("updates.allow.ourhome.to.install.apps.in.the.android.settings.then.go.back.and", "updates")}</p>}
        {installState === "opened" && <p className="android-update__note" role="status">{tr("updates.the.android.installer.has.been.opened.review.the.version.and.confirm.t", "updates")}</p>}

        {result?.status === "available" && !downloading && <div className="android-update__actions">
          {result.downloaded
            ? <Button onClick={() => void install()}><CheckCircle2 size={16} />{tr("updates.install.update", "updates")}</Button>
            : <Button onClick={() => void download()}><Download size={16} />{tr("updates.download.version", "updates")} {result.latestVersion}</Button>}
        </div>}
        {!downloading && <div className="android-update__actions">
          <Button variant="secondary" onClick={check} busy={snapshot.state === "checking"}><RefreshCw size={15} />{tr("updates.check.now", "updates")}</Button>
        </div>}

        <label className="android-update__automatic">
          <input
            type="checkbox"
            checked={automatic}
            onChange={(event) => {
              const enabled = event.target.checked;
              setAutomatic(enabled);
              setAutomaticUpdateCheckEnabled(enabled);
              if (enabled) void checkAndroidUpdate(false);
            }}
          />
          <span><strong>{tr("android.autoCheck", "updates")}</strong><small>{tr("android.autoCheckDescription", "updates")}</small></span>
        </label>
      </section>
    </div>
  );
}
