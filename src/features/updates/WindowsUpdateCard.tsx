import { tr } from "../../i18n";
import { useTranslation } from "react-i18next";
import { useEffect, useRef, useState } from "react";
import { Check, Download, RotateCw } from "lucide-react";
import { Button } from "../../components/ui/Button";
import {
  getWindowsUpdateBridge,
  type WindowsUpdateSnapshot,
} from "./windows-update-contract";
import "./windows-update.css";

type Operation = "checking" | "downloading" | "applying" | null;

const INITIAL_STATE: WindowsUpdateSnapshot = {
  status: "idle",
  currentVersion: "",
  availableVersion: null,
  progress: null,
  error: null,
};

function friendlyError(error: unknown, operation: Operation): string {
  const raw = error instanceof Error ? error.message.toLocaleLowerCase("en-US") : "";

  if (/checksum|sha256|integrity|integridade/.test(raw)) return tr("windows.integrityError", "updates");
  if (/acquirelock|lockfailed|update lock|already in progress|em andamento/.test(raw)) return tr("windows.lockError", "updates");
  if (/notinstalled|not installed|portable|port.til/.test(raw)) return tr("windows.portableError", "updates");
  if (/rate.?limit|status code 403|status code 429|http 403|http 429/.test(raw)) return tr("windows.rateLimitError", "updates");
  if (/enotfound|econnreset|etimedout|timeout|fetch failed|network|socket|dns|connection|conex.o|internet/.test(raw)) return tr("windows.networkError", "updates");

  if (operation === "downloading") return tr("windows.downloadError", "updates");
  if (operation === "applying") return tr("windows.applyError", "updates");
  return tr("windows.checkError", "updates");
}

function presentationSnapshot(snapshot: WindowsUpdateSnapshot, operation: Operation): WindowsUpdateSnapshot {
  if (snapshot.status !== "error") return snapshot;
  return {
    ...snapshot,
    error: friendlyError(new Error(snapshot.error ?? ""), operation),
  };
}

export function WindowsUpdateCard() {
  const { i18n } = useTranslation();
  const bridge = getWindowsUpdateBridge();
  const [snapshot, setSnapshot] = useState(INITIAL_STATE);
  const [operation, setOperation] = useState<Operation>(null);
  const operationRef = useRef<Operation>(null);
  const [consent, setConsent] = useState<"download" | "restart" | null>(null);
  const [announcement, setAnnouncement] = useState("");
  const lastProgressMilestone = useRef(0);

  useEffect(() => {
    if (!bridge) return;
    let active = true;
    void bridge.getState().then((next) => { if (active) setSnapshot(presentationSnapshot(next, null)); }).catch((error: unknown) => {
      if (active) setSnapshot((current) => ({ ...current, status: "error", error: friendlyError(error, null) }));
    });
    const unsubscribe = bridge.subscribe((next) => setSnapshot(presentationSnapshot(next, operationRef.current)));
    return () => { active = false; unsubscribe(); };
  }, [bridge, i18n.language]);

  useEffect(() => {
    if (operation === "checking" || snapshot.status === "checking") setAnnouncement(tr("windows.checking", "updates"));
    else if (snapshot.status === "downloading" && !snapshot.progress) setAnnouncement(tr("windows.preparingDownload", "updates"));
    else if (snapshot.status === "available" && snapshot.availableVersion) setAnnouncement(tr("windows.available", "updates", { version: snapshot.availableVersion }));
    else if (snapshot.status === "upToDate") setAnnouncement(tr("windows.upToDate", "updates"));
    else if (snapshot.status === "downloaded") setAnnouncement(tr("windows.downloaded", "updates"));
    else if (operation === "applying" || snapshot.status === "applying") setAnnouncement(tr("windows.applying", "updates"));
    else if (snapshot.status === "error" && snapshot.error) setAnnouncement(snapshot.error);
  }, [operation, snapshot.status, snapshot.availableVersion, snapshot.error, snapshot.progress, i18n.language]);

  useEffect(() => {
    const percent = snapshot.progress?.percent;
    if (snapshot.status !== "downloading" || percent === undefined) return;
    const milestone = Math.floor(percent / 25) * 25;
    if (milestone >= 25 && milestone > lastProgressMilestone.current) {
      lastProgressMilestone.current = milestone;
      setAnnouncement(tr("windows.downloadProgress", "updates", { percent: milestone }));
    }
  }, [snapshot.status, snapshot.progress, snapshot.progress?.percent, i18n.language]);

  if (!bridge) return null;
  const updateBridge = bridge;

  async function run(nextOperation: Exclude<Operation, null>, action: () => Promise<WindowsUpdateSnapshot>) {
    if (operationRef.current) return;
    operationRef.current = nextOperation;
    setOperation(nextOperation);
    setConsent(null);
    if (nextOperation === "downloading") {
      lastProgressMilestone.current = 0;
      setAnnouncement(tr("windows.preparingDownload", "updates"));
      setSnapshot((current) => ({ ...current, status: "downloading", progress: null, error: null }));
    }
    try {
      setSnapshot(presentationSnapshot(await action(), nextOperation));
    } catch (error) {
      const message = friendlyError(error, nextOperation);
      setSnapshot((current) => ({ ...current, status: "error", error: message }));
    } finally {
      if (nextOperation !== "applying") {
        operationRef.current = null;
        setOperation(null);
      }
    }
  }

  function installAndRestart() {
    if (operationRef.current) return;
    operationRef.current = "applying";
    setOperation("applying");
    setConsent(null);
    setSnapshot((current) => ({ ...current, status: "applying", progress: null, error: null }));
    void updateBridge.installAndRestart().catch((error: unknown) => {
      const message = friendlyError(error, "applying");
      setSnapshot((current) => ({ ...current, status: "error", error: message }));
      operationRef.current = null;
      setOperation(null);
    });
  }

  const checking = operation === "checking" || snapshot.status === "checking";
  const downloading = operation === "downloading" || snapshot.status === "downloading";
  const preparingDownload = downloading && snapshot.progress === null;
  const applying = operation === "applying" || snapshot.status === "applying";
  const hasUpdate = snapshot.status === "available";
  const downloaded = snapshot.status === "downloaded";
  const busy = operation !== null || checking || downloading || applying;

  return (
    <section className="settings-section" aria-labelledby="windows-updates-title">
      <div className="section-heading">
        <div>
          <h2 id="windows-updates-title">{tr("updates.windows.app.updates", "updates")}</h2>
          <p>{tr("updates.updates.ourhome.on.windows.the.home.s.local.data.is.preserved.during.t", "updates")}</p>
        </div>
      </div>
      <div className="windows-update-card">
        <div className="windows-update-card__summary">
          <span>{tr("updates.installed.version", "updates")}</span>
          <strong>{snapshot.currentVersion ? `v${snapshot.currentVersion}` : tr("windows.versionPending", "updates")}</strong>
        </div>
        {hasUpdate && <p className="windows-update-card__message">{tr("updates.version.v", "updates")}{snapshot.availableVersion} {tr("updates.is.available", "updates")}</p>}
        {snapshot.status === "upToDate" && <p className="windows-update-card__message"><Check size={15} />{tr("updates.the.windows.app.is.already.up.to.date", "updates")}</p>}
        {preparingDownload && <p className="windows-update-card__message">{tr("updates.preparing.download", "updates")}</p>}
        {downloading && snapshot.progress && (
          <div className="windows-update-card__progress">
            <div className="windows-update-card__progress-copy"><span>{tr("updates.downloading.windows.update", "updates")}</span><span>{snapshot.progress.percent}{tr("updates.message", "updates")}</span></div>
            <progress aria-label={tr("updates.download.progress", "updates")} max={100} value={snapshot.progress.percent} />
          </div>
        )}
        {downloaded && <p className="windows-update-card__message">{tr("updates.download.completed.restart.ourhome.to.apply", "updates")}</p>}
        {applying && <p className="windows-update-card__message">{tr("updates.preparing.update.and.restarting", "updates")}</p>}
        {snapshot.status === "error" && <p className="form-error">{snapshot.error ?? tr("windows.checkError", "updates")}</p>}

        <div className="windows-update-card__actions">
          <Button variant="secondary" busy={checking || downloading} disabled={busy || downloaded} onClick={() => void run("checking", () => updateBridge.check())}>
            {checking ? tr("windows.checkButtonBusy", "updates") : preparingDownload ? tr("windows.prepareButtonBusy", "updates") : downloading ? tr("windows.downloadButtonBusy", "updates") : tr("windows.checkButton", "updates")}
          </Button>
          {hasUpdate && <Button disabled={busy} onClick={() => setConsent("download")}><Download size={15} />{tr("updates.download.update", "updates")}</Button>}
          {downloaded && <Button disabled={busy} onClick={() => setConsent("restart")}><RotateCw size={15} />{tr("updates.restart.and.apply", "updates")}</Button>}
        </div>

        {consent === "download" && <div className="windows-update-card__consent" role="group" aria-label={tr("updates.confirm.download", "updates")}>
          <span>{tr("updates.download.version.v", "updates")}{snapshot.availableVersion} {tr("updates.for.the.windows.app", "updates")}</span>
          <Button disabled={busy} onClick={() => void run("downloading", () => updateBridge.download())}>{tr("updates.download.update.71552b", "updates")}</Button>
          <Button variant="quiet" disabled={busy} onClick={() => setConsent(null)}>{tr("updates.not.now", "updates")}</Button>
        </div>}
        {consent === "restart" && <div className="windows-update-card__consent" role="group" aria-label={tr("updates.confirm.restart", "updates")}>
          <span>{tr("updates.ourhome.will.be.closed.and.reopened.the.household.s.local.data.will.be", "updates")}</span>
          <Button disabled={busy} onClick={installAndRestart}>{tr("updates.restart.and.apply.update", "updates")}</Button>
          <Button variant="quiet" disabled={busy} onClick={() => setConsent(null)}>{tr("updates.not.now.98b02f", "updates")}</Button>
        </div>}
      </div>
      <span className="windows-update-sr-only" role="status" aria-live="polite" aria-atomic="true">{announcement}</span>
    </section>
  );
}
