import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { AlertCircle, CheckCircle2, Download, RefreshCw, ShieldCheck } from "lucide-react";
import { Button } from "../../components/ui/Button";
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
          setProgressAnnouncement(`Download ${Math.min(100, milestone)}% concluído.`);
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
    setProgressAnnouncement("Download iniciado.");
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
        setProgressAnnouncement("Download concluído.");
      }
    } catch (error) {
      setOperationError(error instanceof Error && error.message ? error.message : "Não foi possível baixar a atualização. Tente novamente.");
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
      setOperationError(error instanceof Error && error.message ? error.message : "Não foi possível abrir o instalador do Android. Tente novamente.");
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
          <h2>Atualizações do OurHome</h2>
          <p>Consulte versões estáveis publicadas. A verificação usa a internet e não depende do computador da casa.</p>
        </div>
      </div>

      <section className="android-update__card" aria-label="Atualizações do aplicativo">
        <div className="android-update__status">
          <span className={`android-update__icon${result?.status === "available" ? " is-available" : ""}`}>
            {result?.status === "available" ? <Download size={18} /> : result?.status === "signature_mismatch" || snapshot.state === "error" ? <AlertCircle size={18} /> : <ShieldCheck size={18} />}
          </span>
          <div>
            <strong>{result?.status === "available" ? `Versão ${result.latestVersion} disponível` : result?.status === "signature_mismatch" ? "Assinatura incompatível" : result?.status === "up_to_date" ? "OurHome atualizado" : snapshot.state === "error" && !result ? "Não foi possível verificar" : snapshot.state === "checking" ? "Verificando atualizações…" : "Atualizações estáveis"}</strong>
            <p>{result?.message ?? (snapshot.state === "error" ? snapshot.message : "A versão instalada será comparada com a release estável do GitHub.")}</p>
          </div>
        </div>

        {snapshot.state === "error" && result && <p className="form-error" role="alert">{snapshot.message}</p>}

        {result && <p className="android-update__versions">Instalada {result.currentVersion} · Mais recente {result.latestVersion}</p>}

        {downloading && <div className="android-update__progress">
          <div><span>Baixando atualização</span><span aria-hidden="true">{progress?.totalBytes ? `${percent}%` : "Iniciando…"}</span></div>
          <progress aria-label="Progresso do download da atualização" max={100} value={percent} />
          <Button variant="quiet" onClick={() => void androidUpdater.cancelDownload()}>Cancelar download</Button>
        </div>}

        <span className="sr-only" aria-live="polite" aria-atomic="true">{progressAnnouncement}</span>
        {operationError && <p className="form-error" role="alert">{operationError}</p>}
        {downloadCancelled && <p className="android-update__note" role="status">Download cancelado. Nenhum arquivo parcial será instalado.</p>}
        {installState === "permission" && <p className="android-update__note" role="status">Permita que o OurHome instale aplicativos nas configurações do Android. Depois, volte e toque em Instalar atualização.</p>}
        {installState === "opened" && <p className="android-update__note" role="status">O instalador do Android foi aberto. Revise a versão e confirme a instalação na tela do sistema.</p>}

        {result?.status === "available" && !downloading && <div className="android-update__actions">
          {result.downloaded
            ? <Button onClick={() => void install()}><CheckCircle2 size={16} />Instalar atualização</Button>
            : <Button onClick={() => void download()}><Download size={16} />Baixar versão {result.latestVersion}</Button>}
        </div>}
        {!downloading && <div className="android-update__actions">
          <Button variant="secondary" onClick={check} busy={snapshot.state === "checking"}><RefreshCw size={15} />Verificar agora</Button>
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
          <span><strong>Verificar automaticamente</strong><small>Na abertura do app e a cada 12 horas enquanto ele estiver em uso.</small></span>
        </label>
      </section>
    </div>
  );
}
