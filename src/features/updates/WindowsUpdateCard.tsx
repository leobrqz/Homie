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

  if (/checksumfailed|checksum|hash mismatch|integrity/.test(raw)) {
    return "O arquivo da atualização não passou na verificação de integridade. Verifique novamente e tente baixar outra vez.";
  }
  if (/acquirelock|lockfailed|update lock|already in progress/.test(raw)) {
    return "Outra atualização já está em andamento. Feche outras janelas do OurHome e tente novamente.";
  }
  if (/notinstalled|not installed|portable|instalação portátil/.test(raw)) {
    return "Atualizações estão disponíveis na instalação portátil do OurHome para Windows. Seus dados locais continuam preservados.";
  }
  if (/rate.?limit|status code 403|status code 429|http 403|http 429/.test(raw)) {
    return "O GitHub limitou temporariamente as consultas. Aguarde alguns minutos e tente verificar novamente.";
  }
  if (/enotfound|econnreset|etimedout|timeout|fetch failed|network|socket|dns|connection/.test(raw)) {
    return "Não foi possível conectar ao GitHub. Confira sua conexão com a internet e tente novamente.";
  }

  if (operation === "downloading") {
    return "Não foi possível baixar a atualização do Windows. Confira sua conexão e tente novamente; a atualização não foi aplicada.";
  }
  if (operation === "applying") {
    return "Não foi possível preparar a atualização para reinício. Feche e abra o OurHome e tente novamente.";
  }
  return "Não foi possível verificar atualizações do Windows. Confira sua conexão e tente novamente.";
}

function presentationSnapshot(snapshot: WindowsUpdateSnapshot, operation: Operation): WindowsUpdateSnapshot {
  if (snapshot.status !== "error") return snapshot;
  return {
    ...snapshot,
    error: friendlyError(new Error(snapshot.error ?? ""), operation),
  };
}

export function WindowsUpdateCard() {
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
  }, [bridge]);

  useEffect(() => {
    if (operation === "checking" || snapshot.status === "checking") setAnnouncement("Verificando se há uma atualização para o aplicativo Windows.");
    else if (snapshot.status === "downloading" && !snapshot.progress) {
      setAnnouncement("Preparando o download da atualização do aplicativo Windows.");
    } else if (snapshot.status === "available" && snapshot.availableVersion) {
      setAnnouncement(`A versão ${snapshot.availableVersion} está disponível para o aplicativo Windows.`);
    } else if (snapshot.status === "upToDate") {
      setAnnouncement("O aplicativo Windows já está na versão mais recente.");
    } else if (snapshot.status === "downloaded") {
      setAnnouncement("Download concluído. A atualização está pronta para ser aplicada ao reiniciar o aplicativo.");
    } else if (operation === "applying" || snapshot.status === "applying") {
      setAnnouncement("Preparando a atualização e reiniciando o aplicativo Windows.");
    } else if (snapshot.status === "error" && snapshot.error) {
      setAnnouncement(snapshot.error);
    }
  }, [operation, snapshot.status, snapshot.availableVersion, snapshot.error, snapshot.progress]);

  useEffect(() => {
    const percent = snapshot.progress?.percent;
    if (snapshot.status !== "downloading" || percent === undefined) return;
    const milestone = Math.floor(percent / 25) * 25;
    if (milestone >= 25 && milestone > lastProgressMilestone.current) {
      lastProgressMilestone.current = milestone;
      setAnnouncement(`Download da atualização do Windows: ${milestone}%.`);
    }
  }, [snapshot.status, snapshot.progress, snapshot.progress?.percent]);

  if (!bridge) return null;
  const updateBridge = bridge;

  async function run(nextOperation: Exclude<Operation, null>, action: () => Promise<WindowsUpdateSnapshot>) {
    if (operationRef.current) return;
    operationRef.current = nextOperation;
    setOperation(nextOperation);
    setConsent(null);
    if (nextOperation === "downloading") {
      lastProgressMilestone.current = 0;
      setAnnouncement("Preparando o download da atualização do aplicativo Windows.");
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
          <h2 id="windows-updates-title">Atualizações do aplicativo Windows</h2>
          <p>Atualiza o OurHome no Windows. Os dados locais da casa são preservados durante a atualização.</p>
        </div>
      </div>
      <div className="windows-update-card">
        <div className="windows-update-card__summary">
          <span>Versão instalada</span>
          <strong>{snapshot.currentVersion ? `v${snapshot.currentVersion}` : "Consultando…"}</strong>
        </div>
        {hasUpdate && <p className="windows-update-card__message">A versão v{snapshot.availableVersion} está disponível.</p>}
        {snapshot.status === "upToDate" && <p className="windows-update-card__message"><Check size={15} />O aplicativo Windows já está atualizado.</p>}
        {preparingDownload && <p className="windows-update-card__message">Preparando download…</p>}
        {downloading && snapshot.progress && (
          <div className="windows-update-card__progress">
            <div className="windows-update-card__progress-copy"><span>Baixando atualização do Windows</span><span>{snapshot.progress.percent}%</span></div>
            <progress aria-label="Progresso do download" max={100} value={snapshot.progress.percent} />
          </div>
        )}
        {downloaded && <p className="windows-update-card__message">Download concluído. Reinicie o OurHome para aplicar.</p>}
        {applying && <p className="windows-update-card__message">Preparando a atualização e reiniciando…</p>}
        {snapshot.status === "error" && <p className="form-error">{snapshot.error ?? "Não foi possível verificar atualizações do Windows. Tente novamente."}</p>}

        <div className="windows-update-card__actions">
          <Button variant="secondary" busy={checking || downloading} disabled={busy || downloaded} onClick={() => void run("checking", () => updateBridge.check())}>
            {checking ? "Verificando atualizações…" : preparingDownload ? "Preparando download…" : downloading ? "Baixando atualização…" : "Verificar atualizações"}
          </Button>
          {hasUpdate && <Button disabled={busy} onClick={() => setConsent("download")}><Download size={15} />Baixar atualização</Button>}
          {downloaded && <Button disabled={busy} onClick={() => setConsent("restart")}><RotateCw size={15} />Reiniciar e aplicar</Button>}
        </div>

        {consent === "download" && <div className="windows-update-card__consent" role="group" aria-label="Confirmar download">
          <span>Baixar a versão v{snapshot.availableVersion} para o aplicativo Windows?</span>
          <Button disabled={busy} onClick={() => void run("downloading", () => updateBridge.download())}>Baixar atualização</Button>
          <Button variant="quiet" disabled={busy} onClick={() => setConsent(null)}>Agora não</Button>
        </div>}
        {consent === "restart" && <div className="windows-update-card__consent" role="group" aria-label="Confirmar reinício">
          <span>O OurHome será fechado e aberto novamente. Os dados locais da casa serão mantidos.</span>
          <Button disabled={busy} onClick={installAndRestart}>Reiniciar e aplicar atualização</Button>
          <Button variant="quiet" disabled={busy} onClick={() => setConsent(null)}>Agora não</Button>
        </div>}
      </div>
      <span className="windows-update-sr-only" role="status" aria-live="polite" aria-atomic="true">{announcement}</span>
    </section>
  );
}
