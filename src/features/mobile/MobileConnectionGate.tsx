import { useCallback, useEffect, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { BarcodeFormat, BarcodeScanner } from "@capacitor-mlkit/barcode-scanning";
import { ArrowRight, House, ScanLine, WifiOff } from "lucide-react";
import {
  mobileConnectionStatus,
  pairMobileDevice,
  type MobileConnectionState,
  type MobilePairingPayload,
} from "../../lib/api";
import { Button } from "../../components/ui/Button";
import "./mobile-connection.css";

const STATUS_INTERVAL_MS = 15_000;

export function MobileConnectionGate({ children }: { children: React.ReactNode }) {
  const queryClient = useQueryClient();
  const [state, setState] = useState<MobileConnectionState | null>(null);
  const [everOnline, setEverOnline] = useState(false);
  const [pairAgain, setPairAgain] = useState(false);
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
  if (!state.paired || pairAgain) return <MobilePairScreen onPaired={() => { setPairAgain(false); void refresh(); }} />;
  if (state.online && !state.authorized) return <RevokedScreen onPairAgain={() => setPairAgain(true)} />;
  if (!state.online && !everOnline) return <OfflineScreen onRetry={() => void refresh()} onPairAgain={() => setPairAgain(true)} />;

  return (
    <>
      {!state.online && <div className="mobile-connection-banner" role="status"><WifiOff size={16} /><span>Sem conexão com o computador. O OurHome não está salvando alterações.</span><button type="button" onClick={() => void refresh()}>Tentar novamente</button><button type="button" onClick={() => setPairAgain(true)}>Ler novo QR</button></div>}
      {children}
    </>
  );
}

function OfflineScreen({ onRetry, onPairAgain }: { onRetry: () => void; onPairAgain: () => void }) {
  return (
    <main className="setup-shell mobile-pair-shell">
      <section className="setup-card mobile-pair-card" aria-labelledby="mobile-offline-title">
        <div className="mobile-pair-brand"><span className="brand-mark"><House size={18} /></span><strong>OurHome</strong></div>
        <span className="mobile-pair-eyebrow">Conexão com o computador</span>
        <h1 id="mobile-offline-title">Computador indisponível</h1>
        <p className="muted">Os dados ficam no computador. Confira se ele e o servidor estão ligados e se este aparelho tem uma rota privada local ou Tailscale até o computador. O OurHome não guarda alterações para enviar depois.</p>
        <div className="mobile-pair-form"><Button onClick={onRetry}>Tentar novamente</Button><Button variant="secondary" onClick={onPairAgain}>Ler novo QR de conexão</Button></div>
        <p className="mobile-pair-note"><WifiOff size={15} />Nenhuma gravação foi enviada enquanto o computador estava indisponível.</p>
      </section>
    </main>
  );
}

function RevokedScreen({ onPairAgain }: { onPairAgain: () => void }) {
  return (
    <main className="setup-shell mobile-pair-shell">
      <section className="setup-card mobile-pair-card" aria-labelledby="mobile-revoked-title">
        <div className="mobile-pair-brand"><span className="brand-mark"><House size={18} /></span><strong>OurHome</strong></div>
        <span className="mobile-pair-eyebrow">Acesso encerrado</span>
        <h1 id="mobile-revoked-title">Pareie este aparelho novamente</h1>
        <p className="muted">O acesso deste aparelho foi revogado no computador. Gere um novo QR em Configurações → Acesso pelo celular.</p>
        <Button onClick={onPairAgain}>Ler novo QR</Button>
      </section>
    </main>
  );
}

function MobilePairScreen({ onPaired }: { onPaired: () => void }) {
  const [qrText, setQrText] = useState("");
  const [deviceLabel, setDeviceLabel] = useState("Meu celular");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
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
        <p className="muted">No computador, abra Configurações → Acesso pelo celular e mostre o QR de pareamento. O computador precisa estar ligado e acessível por uma rede privada local ou Tailscale.</p>
        <form onSubmit={(event) => void connect(event)} className="mobile-pair-form">
          <label className="field-label" htmlFor="mobile-device-name">Nome deste aparelho</label>
          <input id="mobile-device-name" value={deviceLabel} maxLength={80} onChange={(event) => setDeviceLabel(event.target.value)} />
          <label className="field-label" htmlFor="mobile-pair-data">QR de pareamento</label>
          <textarea id="mobile-pair-data" value={qrText} onChange={(event) => setQrText(event.target.value)} placeholder="Aponte a câmera para o QR do computador ou cole aqui o conteúdo do código" required rows={4} />
          <Button type="button" variant="secondary" onClick={() => void scan()}><ScanLine size={16} /> Ler QR com a câmera</Button>
          {error && <p className="form-error" role="alert">{error}</p>}
          <Button type="submit" disabled={!qrText.trim() || busy}>{busy ? "Conectando…" : <>Conectar ao computador <ArrowRight size={16} /></>}</Button>
        </form>
        <p className="mobile-pair-note"><WifiOff size={15} />Os dados ficam no computador. Sem conexão, o app não grava alterações.</p>
      </section>
    </main>
  );
}
