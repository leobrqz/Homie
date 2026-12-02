import { useTranslation } from "react-i18next";
import { tr } from "../../i18n";
import { localizedErrorMessage } from "../../i18n/errors";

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
import { LanguageSwitcher } from "../../components/LanguageSwitcher";
import { AndroidUpdateCard } from "../updates/AndroidUpdateCard";
import "./mobile-connection.css";

const STATUS_INTERVAL_MS = 15_000;

export function MobileConnectionGate({ children }: { children: React.ReactNode }) {
  useTranslation();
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

  if (!state) return <div className="boot"><div className="boot-message" role="status"><span className="brand-mark"><House size={18} /></span><span>{tr("mobile.checking.connection", "mobile")}</span></div><LanguageSwitcher /></div>;
  if (showRecoverySettings) return <MobileRecoverySettings onBack={closeRecoverySettings} onPairAgain={openPairingFromRecovery} />;
  if (!state.paired || pairAgain) return <MobilePairScreen onPaired={() => { setPairAgain(false); void refresh(); }} onOpenSettings={openRecoverySettings} />;
  if (state.online && !state.authorized) return <RevokedScreen onPairAgain={() => setPairAgain(true)} onOpenSettings={openRecoverySettings} />;
  if (!state.online && !everOnline) return <OfflineScreen onRetry={() => void refresh()} onPairAgain={() => setPairAgain(true)} onOpenSettings={openRecoverySettings} />;

  return (
    <>
      {!state.online && <div className="mobile-connection-banner"><WifiOff size={16} /><span role="status">{tr("mobile.no.connection.to.the.computer.ourhome.is.not.saving.changes", "mobile")}</span><button type="button" onClick={() => void refresh()}>{tr("mobile.try.again", "mobile")}</button><button type="button" onClick={() => setPairAgain(true)}>{tr("mobile.scan.new.qr.code", "mobile")}</button><button type="button" onClick={openRecoverySettings}>{tr("mobile.app.settings", "mobile")}</button></div>}
      {children}
    </>
  );
}

function MobileRecoverySettings({ onBack, onPairAgain }: { onBack: () => void; onPairAgain: () => void }) {
  useTranslation();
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
            <span>{tr("mobile.back.to.connection", "mobile")}</span>
          </button>
          <div className="mobile-pair-brand"><span className="brand-mark"><House size={18} /></span><strong>{tr("mobile.ourhome", "mobile")}</strong></div>
        </div>
        <h1 id="mobile-recovery-title" ref={titleRef} tabIndex={-1}>{tr("mobile.recovery.settings", "mobile")}</h1>
        <p className="muted">{tr("mobile.these.options.work.without.a.connection.to.the.home.they.do.not.displa", "mobile")}</p>
        <AndroidUpdateCard />
        <section className="mobile-recovery-section" aria-labelledby="mobile-recovery-connection-title">
          <h2 id="mobile-recovery-connection-title">{tr("mobile.connection.to.the.home", "mobile")}</h2>
          <p className="muted">{tr("mobile.use.a.new.qr.code.if.the.network.address.or.this.device.pairing.has.ch", "mobile")}</p>
          <Button onClick={onPairAgain}><ScanLine size={16} /> {tr("mobile.scan.new.connection.qr.code", "mobile")}</Button>
        </section>
        <LanguageSwitcher />
      </section>
    </main>
  );
}

function OfflineScreen({ onRetry, onPairAgain, onOpenSettings }: { onRetry: () => void; onPairAgain: () => void; onOpenSettings: () => void }) {
  useTranslation();
  return (
    <main className="setup-shell mobile-pair-shell">
      <section className="setup-card mobile-pair-card" aria-labelledby="mobile-offline-title">
        <div className="mobile-pair-brand"><span className="brand-mark"><House size={18} /></span><strong>{tr("mobile.ourhome.402233", "mobile")}</strong></div>
        <span className="mobile-pair-eyebrow">{tr("mobile.connection.to.the.computer", "mobile")}</span>
        <h1 id="mobile-offline-title">{tr("mobile.computer.unavailable", "mobile")}</h1>
        <p className="muted">{tr("mobile.the.data.is.stored.on.the.computer.check.that.it.and.the.server.are.sw", "mobile")}</p>
        <div className="mobile-pair-form"><Button onClick={onRetry}>{tr("mobile.try.again.04fc24", "mobile")}</Button><Button variant="secondary" onClick={onPairAgain}>{tr("mobile.scan.new.connection.qr.code.3566e6", "mobile")}</Button><Button variant="quiet" onClick={onOpenSettings}><Settings2 size={16} /> {tr("mobile.app.settings.67a888", "mobile")}</Button></div>
        <p className="mobile-pair-note"><WifiOff size={15} />{tr("mobile.no.recordings.were.sent.while.the.computer.was.unavailable", "mobile")}</p>
        <LanguageSwitcher />
      </section>
    </main>
  );
}

function RevokedScreen({ onPairAgain, onOpenSettings }: { onPairAgain: () => void; onOpenSettings: () => void }) {
  useTranslation();
  return (
    <main className="setup-shell mobile-pair-shell">
      <section className="setup-card mobile-pair-card" aria-labelledby="mobile-revoked-title">
        <div className="mobile-pair-brand"><span className="brand-mark"><House size={18} /></span><strong>{tr("mobile.ourhome.402233", "mobile")}</strong></div>
        <span className="mobile-pair-eyebrow">{tr("mobile.access.terminated", "mobile")}</span>
        <h1 id="mobile-revoked-title">{tr("mobile.pair.this.device.again", "mobile")}</h1>
        <p className="muted">{tr("mobile.access.for.this.device.has.been.revoked.on.the.computer.generate.a.new", "mobile")}</p>
        <div className="mobile-pair-form"><Button onClick={onPairAgain}>{tr("mobile.scan.new.qr.code.3064f7", "mobile")}</Button><Button variant="quiet" onClick={onOpenSettings}><Settings2 size={16} /> {tr("mobile.app.settings.67a888", "mobile")}</Button></div>
        <LanguageSwitcher />
      </section>
    </main>
  );
}


function mobileErrorMessage(error: unknown, fallbackKey: string): string {
  const code = (error as { code?: unknown } | null)?.code;
  return typeof code === "string" ? localizedErrorMessage(error) : tr(fallbackKey, "mobile");
}

function MobilePairScreen({ onPaired, onOpenSettings }: { onPaired: () => void; onOpenSettings: () => void }) {
  useTranslation();
  const [qrText, setQrText] = useState("");
  const [deviceLabel, setDeviceLabel] = useState(() => tr("pair.deviceDefault", "mobile"));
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
      if (mounted.current) setDiscoveryError(mobileErrorMessage(new Error(), "discovery.failure"));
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
      if (!value) { setError(tr("scan.empty", "mobile")); return; }
      setQrText(value);
    } catch (cause) {
      setError(mobileErrorMessage(cause, "scan.failure"));
    }
  };
  const connect = async (event: React.FormEvent) => {
    event.preventDefault();
    setError("");
    setBusy(true);
    try {
      const payload = JSON.parse(qrText) as MobilePairingPayload;
      if (payload.version !== 1 || typeof payload.baseUrl !== "string" || typeof payload.code !== "string" || typeof payload.certificateSha256 !== "string" || typeof payload.expiresAt !== "string")
        throw Object.assign(new Error("invalid pairing payload"), { code: "invalid_pairing" });
      await pairMobileDevice(payload, deviceLabel.trim() || payload.suggestedDeviceLabel || tr("pair.deviceAndroid", "mobile"));
      onPaired();
    } catch (cause) {
      setError(mobileErrorMessage(cause, "pair.failure"));
    } finally {
      setBusy(false);
    }
  };
  return (
    <main className="setup-shell mobile-pair-shell">
      <section className="setup-card mobile-pair-card" aria-labelledby="mobile-pair-title">
        <div className="mobile-pair-brand"><span className="brand-mark"><House size={18} /></span><strong>{tr("mobile.ourhome.402233", "mobile")}</strong></div>
        <span className="mobile-pair-eyebrow">{tr("mobile.connection.to.the.computer.5dad2b", "mobile")}</span>
        <h1 id="mobile-pair-title">{tr("mobile.connect.this.home", "mobile")}</h1>
        <p className="muted">{tr("mobile.on.your.computer.enable.mobile.access.and.keep.the.pairing.qr.code.han", "mobile")}</p>
        {discoveryAvailable && <section className="mobile-discovery" aria-labelledby="mobile-discovery-title">
          <div className="mobile-discovery-heading">
            <div>
              <h2 id="mobile-discovery-title">{tr("mobile.computers.on.this.network", "mobile")}</h2>
              <p>{tr("mobile.this.list.only.helps.you.locate.the.computer.scan.the.qr.code.displaye", "mobile")}</p>
            </div>
            <Button type="button" variant="secondary" onClick={() => void searchComputers()} disabled={discoveryLoading} aria-label={tr("mobile.search.for.computers.again", "mobile")}>
              <RefreshCw size={16} className={discoveryLoading ? "is-spinning" : undefined} />
              {discoveryLoading ? tr("mobile.searching", "mobile") : tr("mobile.refresh", "mobile")}
            </Button>
          </div>
          {discoveryLoading && candidates.length === 0 && <p className="mobile-discovery-status" role="status"><Radar size={16} /> {tr("mobile.searching.for.computers.for.a.few.moments", "mobile")}</p>}
          {!discoveryLoading && candidates.length === 0 && !discoveryError && <p className="mobile-discovery-empty">{tr("mobile.no.computers.found.on.the.local.wi.fi.or.ethernet.network.to.connect.v", "mobile")}</p>}
          {discoveryError && <p className="form-error" role="alert">{discoveryError}</p>}
          {candidates.length > 0 && <ul className="mobile-discovery-list" aria-label={tr("mobile.computers.found", "mobile")}>
            {candidates.map((candidate) => <li key={candidate.address}>
              <span className="mobile-discovery-icon"><House size={18} /></span>
              <span className="mobile-discovery-details"><strong>{candidate.name}</strong><small>{candidate.address}</small></span>
              <Button
                type="button"
                variant="secondary"
                onClick={() => void scan()}
                aria-label={tr("mobile.open.camera.for.pairing", "mobile", { name: candidate.name, address: candidate.address })}
              >
                {tr("mobile.scan.qr.code", "mobile")} <ArrowRight size={15} />
              </Button>
            </li>)}
          </ul>}
        </section>}
        <form onSubmit={(event) => void connect(event)} className="mobile-pair-form">
          <label className="field-label" htmlFor="mobile-device-name">{tr("mobile.name.of.this.device", "mobile")}</label>
          <input id="mobile-device-name" value={deviceLabel} maxLength={80} onChange={(event) => setDeviceLabel(event.target.value)} />
          <label className="field-label" htmlFor="mobile-pair-data">{tr("mobile.pairing.qr.code", "mobile")}</label>
          <textarea id="mobile-pair-data" value={qrText} onChange={(event) => setQrText(event.target.value)} placeholder={tr("mobile.point.the.camera.at.the.computer.s.qr.code.or.paste.the.code.content.h", "mobile")} required rows={4} />
          <Button type="button" variant="secondary" onClick={() => void scan()}><ScanLine size={16} /> {tr("mobile.scan.qr.code.with.camera", "mobile")}</Button>
          {error && <p className="form-error" role="alert">{error}</p>}
          <Button type="submit" disabled={!qrText.trim() || busy}>{busy ? tr("mobile.connecting", "mobile") : <>{tr("mobile.connect.to.computer", "mobile")} <ArrowRight size={16} /></>}</Button>
        </form>
        <div className="mobile-pair-recovery-action"><Button variant="quiet" onClick={onOpenSettings}><Settings2 size={16} /> {tr("mobile.app.settings.67a888", "mobile")}</Button></div>
        <p className="mobile-pair-note"><WifiOff size={15} />{tr("mobile.the.data.remains.on.the.computer.without.a.connection.the.app.doesn.t.", "mobile")}</p>
        <LanguageSwitcher />
      </section>
    </main>
  );
}
