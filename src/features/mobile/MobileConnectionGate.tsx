import { useCallback, useEffect, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { BarcodeFormat, BarcodeScanner } from "@capacitor-mlkit/barcode-scanning";
import { ArrowLeft, ArrowRight, House, Radar, RefreshCw, ScanLine, Settings2, WifiOff } from "lucide-react";
import {
  cancelMobileDiscovery,
  discoverMobileComputers,
  isNativeApp,
  mobileConnectionStatus,
  pairMobileDevice,
  type MobileConnectionState,
  type MobileDiscoveryCandidate,
  type MobilePairingPayload,
} from "../../lib/api";
import { Button } from "../../components/ui/Button";
import { AndroidUpdateCard } from "../updates/AndroidUpdateCard";
import "./mobile-connection.css";

const STATUS_INTERVAL_MS = 15_000;

export function MobileConnectionGate({ children }: { children: React.ReactNode }) {
  const queryClient = useQueryClient();
  const [state, setState] = useState<MobileConnectionState | null>(null);
  const [everOnline, setEverOnline] = useState(false);
  const [pairAgain, setPairAgain] = useState(false);
  const [showRecoverySettings, setShowRecoverySettings] = useState(false);
  const refresh = useCallback(async () => {
    try {
      const next = await mobileConnectionStatus();
      if (next.online && !next.authorized) queryClient.clear();
      setState(next);
      if (next.online && next.authorized) setEverOnline(true);
      return next;
    } catch {
      const next = { paired: true, online: false, authorized: false };
      setState(next);
      return next;
    }
  }, [queryClient]);

  const openRecoverySettings = () => setShowRecoverySettings(true);
  const closeRecoverySettings = () => setShowRecoverySettings(false);
  const openPairingFromRecovery = () => {
    setShowRecoverySettings(false);
    setPairAgain(true);
  };

  useEffect(() => {
    let active = true;
    const check = async () => {
      const next = await mobileConnectionStatus().catch(() => ({ paired: true, online: false, authorized: false }));
      if (!active) return;
      if (next.online && !next.authorized) queryClient.clear();
      setState(next);
      if (next.online && next.authorized) setEverOnline(true);
    };
    void check();
    const timer = window.setInterval(() => void check(), STATUS_INTERVAL_MS);
    return () => { active = false; window.clearInterval(timer); };
  }, [queryClient]);

  if (!state) return <div className="boot" role="status"><span className="brand-mark"><House size={18} /></span><span>Conferindo conexão…</span></div>;
  if (showRecoverySettings) return <MobileRecoverySettings onBack={closeRecoverySettings} onPairAgain={openPairingFromRecovery} />;
  if (!state.paired || pairAgain) return <MobilePairScreen onPaired={() => { setPairAgain(false); void refresh(); }} onOpenSettings={openRecoverySettings} />;
  if (state.online && !state.authorized) return <RevokedScreen onPairAgain={() => setPairAgain(true)} onOpenSettings={openRecoverySettings} />;
  if (!state.online && !everOnline) return <OfflineScreen onRetry={() => void refresh()} onPairAgain={() => setPairAgain(true)} onOpenSettings={openRecoverySettings} />;

  return (
    <>
      {!state.online && <div className="mobile-connection-banner"><WifiOff size={16} /><span role="status">Sem conexão com o computador. O OurHome não está salvando alterações.</span><button type="button" onClick={() => void refresh()}>Tentar novamente</button><button type="button" onClick={() => setPairAgain(true)}>Ler novo QR</button><button type="button" onClick={openRecoverySettings}>Configurações do aplicativo</button></div>}
      {children}
    </>
  );
}

function MobileRecoverySettings({ onBack, onPairAgain }: { onBack: () => void; onPairAgain: () => void }) {
  const titleRef = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    titleRef.current?.focus();
  }, []);

  return (
    <main className="setup-shell mobile-recovery-shell">
      <section className="mobile-recovery-card" aria-labelledby="mobile-recovery-title">
        <div className="mobile-recovery-header">
          <button type="button" className="mobile-recovery-back" onClick={onBack}>
            <ArrowLeft size={18} />
            <span>Voltar para conexão</span>
          </button>
          <div className="mobile-pair-brand"><span className="brand-mark"><House size={18} /></span><strong>OurHome</strong></div>
        </div>
        <h1 id="mobile-recovery-title" ref={titleRef} tabIndex={-1}>Configurações de recuperação</h1>
        <p className="muted">Estas opções funcionam sem conexão com a casa. Elas não exibem nem alteram dados domésticos.</p>
        <AndroidUpdateCard />
        <section className="mobile-recovery-section" aria-labelledby="mobile-recovery-connection-title">
          <h2 id="mobile-recovery-connection-title">Conexão com a casa</h2>
          <p className="muted">Use um novo QR quando o endereço da rede ou o vínculo deste aparelho tiver mudado.</p>
          <Button onClick={onPairAgain}><ScanLine size={16} /> Ler novo QR de conexão</Button>
        </section>
      </section>
    </main>
  );
}

function OfflineScreen({ onRetry, onPairAgain, onOpenSettings }: { onRetry: () => void; onPairAgain: () => void; onOpenSettings: () => void }) {
  return (
    <main className="setup-shell mobile-pair-shell">
      <section className="setup-card mobile-pair-card" aria-labelledby="mobile-offline-title">
        <div className="mobile-pair-brand"><span className="brand-mark"><House size={18} /></span><strong>OurHome</strong></div>
        <span className="mobile-pair-eyebrow">Conexão com o computador</span>
        <h1 id="mobile-offline-title">Computador indisponível</h1>
        <p className="muted">Os dados ficam no computador. Confira se ele e o servidor estão ligados e se este aparelho tem uma rota privada local ou Tailscale até o computador. O OurHome não guarda alterações para enviar depois.</p>
        <div className="mobile-pair-form"><Button onClick={onRetry}>Tentar novamente</Button><Button variant="secondary" onClick={onPairAgain}>Ler novo QR de conexão</Button><Button variant="quiet" onClick={onOpenSettings}><Settings2 size={16} /> Configurações do aplicativo</Button></div>
        <p className="mobile-pair-note"><WifiOff size={15} />Nenhuma gravação foi enviada enquanto o computador estava indisponível.</p>
      </section>
    </main>
  );
}

function RevokedScreen({ onPairAgain, onOpenSettings }: { onPairAgain: () => void; onOpenSettings: () => void }) {
  return (
    <main className="setup-shell mobile-pair-shell">
      <section className="setup-card mobile-pair-card" aria-labelledby="mobile-revoked-title">
        <div className="mobile-pair-brand"><span className="brand-mark"><House size={18} /></span><strong>OurHome</strong></div>
        <span className="mobile-pair-eyebrow">Acesso encerrado</span>
        <h1 id="mobile-revoked-title">Pareie este aparelho novamente</h1>
        <p className="muted">O acesso deste aparelho foi revogado no computador. Gere um novo QR em Configurações → Acesso pelo celular.</p>
        <div className="mobile-pair-form"><Button onClick={onPairAgain}>Ler novo QR</Button><Button variant="quiet" onClick={onOpenSettings}><Settings2 size={16} /> Configurações do aplicativo</Button></div>
      </section>
    </main>
  );
}

function MobilePairScreen({ onPaired, onOpenSettings }: { onPaired: () => void; onOpenSettings: () => void }) {
  const [qrText, setQrText] = useState("");
  const [deviceLabel, setDeviceLabel] = useState("Meu celular");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [candidates, setCandidates] = useState<MobileDiscoveryCandidate[]>([]);
  const [discoveryLoading, setDiscoveryLoading] = useState(false);
  const [discoveryError, setDiscoveryError] = useState("");
  const [discoveryAvailable, setDiscoveryAvailable] = useState(false);
  const mounted = useRef(true);
  const discoveryPending = useRef(false);
  const searchComputers = useCallback(async () => {
    if (!isNativeApp() || discoveryPending.current) return;
    discoveryPending.current = true;
    setDiscoveryAvailable(true);
    setDiscoveryLoading(true);
    setDiscoveryError("");
    try {
      const result = await discoverMobileComputers();
      if (mounted.current) setCandidates(result);
    } catch {
      if (mounted.current) setDiscoveryError("Não foi possível buscar computadores nesta rede. Confira se o celular e o computador estão na mesma rede Wi-Fi ou Ethernet.");
    } finally {
      discoveryPending.current = false;
      if (mounted.current) setDiscoveryLoading(false);
    }
  }, []);
  useEffect(() => {
    mounted.current = true;
    if (isNativeApp()) void searchComputers();
    return () => {
      mounted.current = false;
      if (discoveryPending.current) void cancelMobileDiscovery().catch(() => undefined);
    };
  }, [searchComputers]);
  const scan = async () => {
    setError("");
    try {
      const result = await BarcodeScanner.scan({ formats: [BarcodeFormat.QrCode] });
      const value = result.barcodes[0]?.rawValue;
      if (!value) throw new Error("Nenhum QR foi lido.");
      setQrText(value);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Não foi possível ler o QR. Cole o código abaixo para continuar.");
    }
  };
  const connect = async (event: React.FormEvent) => {
    event.preventDefault();
    setError("");
    setBusy(true);
    try {
      const payload = JSON.parse(qrText) as MobilePairingPayload;
      if (payload.version !== 1 || typeof payload.baseUrl !== "string" || typeof payload.code !== "string" || typeof payload.certificateSha256 !== "string" || typeof payload.expiresAt !== "string")
        throw new Error("O conteúdo não é um QR de pareamento do OurHome.");
      await pairMobileDevice(payload, deviceLabel.trim() || payload.suggestedDeviceLabel || "Aparelho Android");
      onPaired();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Não foi possível conectar ao computador.");
    } finally {
      setBusy(false);
    }
  };
  return (
    <main className="setup-shell mobile-pair-shell">
      <section className="setup-card mobile-pair-card" aria-labelledby="mobile-pair-title">
        <div className="mobile-pair-brand"><span className="brand-mark"><House size={18} /></span><strong>OurHome</strong></div>
        <span className="mobile-pair-eyebrow">Conexão com o computador</span>
        <h1 id="mobile-pair-title">Conecte esta casa</h1>
        <p className="muted">No computador, ative Acesso pelo celular e deixe o QR de pareamento à mão. A busca automática encontra PCs apenas na mesma rede Wi-Fi ou Ethernet local; ela não descobre computadores pela Tailscale. Para usar a Tailscale, ative o listener do PC no endereço IP Tailscale e escaneie o QR gerado nesse endereço.</p>
        {discoveryAvailable && <section className="mobile-discovery" aria-labelledby="mobile-discovery-title">
          <div className="mobile-discovery-heading">
            <div>
              <h2 id="mobile-discovery-title">Computadores nesta rede</h2>
              <p>Esta lista só ajuda a localizar o computador. Escaneie o QR exibido nele para confirmar a identidade e parear.</p>
            </div>
            <Button type="button" variant="secondary" onClick={() => void searchComputers()} disabled={discoveryLoading} aria-label="Buscar computadores novamente">
              <RefreshCw size={16} className={discoveryLoading ? "is-spinning" : undefined} />
              {discoveryLoading ? "Buscando…" : "Atualizar"}
            </Button>
          </div>
          {discoveryLoading && candidates.length === 0 && <p className="mobile-discovery-status" role="status"><Radar size={16} /> Procurando computadores por alguns instantes…</p>}
          {!discoveryLoading && candidates.length === 0 && !discoveryError && <p className="mobile-discovery-empty">Nenhum computador encontrado na rede Wi-Fi ou Ethernet local. Para conectar pela Tailscale, ative o listener do PC no endereço IP Tailscale e leia o QR gerado para esse endereço.</p>}
          {discoveryError && <p className="form-error" role="alert">{discoveryError}</p>}
          {candidates.length > 0 && <ul className="mobile-discovery-list" aria-label="Computadores encontrados">
            {candidates.map((candidate) => <li key={candidate.address}>
              <span className="mobile-discovery-icon"><House size={18} /></span>
              <span className="mobile-discovery-details"><strong>{candidate.name}</strong><small>{candidate.address}</small></span>
              <Button
                type="button"
                variant="secondary"
                onClick={() => void scan()}
                aria-label={`Abrir a câmera para ler o QR de pareamento de ${candidate.name} (${candidate.address})`}
              >
                Ler QR <ArrowRight size={15} />
              </Button>
            </li>)}
          </ul>}
        </section>}
        <form onSubmit={(event) => void connect(event)} className="mobile-pair-form">
          <label className="field-label" htmlFor="mobile-device-name">Nome deste aparelho</label>
          <input id="mobile-device-name" value={deviceLabel} maxLength={80} onChange={(event) => setDeviceLabel(event.target.value)} />
          <label className="field-label" htmlFor="mobile-pair-data">QR de pareamento</label>
          <textarea id="mobile-pair-data" value={qrText} onChange={(event) => setQrText(event.target.value)} placeholder="Aponte a câmera para o QR do computador ou cole aqui o conteúdo do código" required rows={4} />
          <Button type="button" variant="secondary" onClick={() => void scan()}><ScanLine size={16} /> Ler QR com a câmera</Button>
          {error && <p className="form-error" role="alert">{error}</p>}
          <Button type="submit" disabled={!qrText.trim() || busy}>{busy ? "Conectando…" : <>Conectar ao computador <ArrowRight size={16} /></>}</Button>
        </form>
        <div className="mobile-pair-recovery-action"><Button variant="quiet" onClick={onOpenSettings}><Settings2 size={16} /> Configurações do aplicativo</Button></div>
        <p className="mobile-pair-note"><WifiOff size={15} />Os dados ficam no computador. Sem conexão, o app não grava alterações.</p>
      </section>
    </main>
  );
}
