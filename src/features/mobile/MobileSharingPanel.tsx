import { useEffect, useState } from "react";
import QRCode from "qrcode";
import { Check, Copy, Laptop, Plus, RefreshCw, ShieldCheck, Smartphone, Wifi, WifiOff } from "lucide-react";
import { api, isNativeApp, type MobilePairingPayload } from "../../lib/api";
import { Button } from "../../components/ui/Button";
import "./mobile-sharing.css";

type LanInterface = { name: string; address: string };
type LanStatus = { running: boolean; address: string | null; port: number; fingerprint: string | null };
type Device = { id: string; label: string; createdAt: string; revokedAt: string | null };

export function MobileSharingPanel() {
  const [interfaces, setInterfaces] = useState<LanInterface[]>([]);
  const [status, setStatus] = useState<LanStatus>({ running: false, address: null, port: 3032, fingerprint: null });
  const [devices, setDevices] = useState<Device[]>([]);
  const [selectedAddress, setSelectedAddress] = useState("");
  const [pairing, setPairing] = useState<MobilePairingPayload | null>(null);
  const [qrImage, setQrImage] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const refresh = async () => {
    const [lanInterfaces, lanStatus, linkedDevices] = await Promise.all([
      api<LanInterface[]>("/api/mobile/lan/interfaces"),
      api<LanStatus>("/api/mobile/lan/status"),
      api<Device[]>("/api/mobile/devices"),
    ]);
    setInterfaces(lanInterfaces);
    setStatus(lanStatus);
    setDevices(linkedDevices);
    setSelectedAddress((current) => lanInterfaces.some((item) => item.address === current) ? current : lanStatus.address ?? lanInterfaces[0]?.address ?? "");
  };

  useEffect(() => {
    let active = true;
    void refresh().catch((cause: unknown) => {
      if (active) setError(cause instanceof Error ? cause.message : "Não foi possível carregar as opções de rede.");
    });
    return () => { active = false; };
  }, []);

  const start = async () => {
    setBusy(true); setError(""); setNotice(""); setPairing(null); setQrImage("");
    try {
      await api("/api/mobile/lan/start", { body: { address: selectedAddress } });
      await refresh();
      setNotice("O acesso pelo celular está disponível neste endereço.");
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Não foi possível iniciar o acesso móvel."); }
    finally { setBusy(false); }
  };

  const stop = async () => {
    setBusy(true); setError(""); setNotice(""); setPairing(null); setQrImage("");
    try {
      await api("/api/mobile/lan/stop", { body: {} });
      await refresh();
      setNotice("O acesso pelo celular foi encerrado.");
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Não foi possível encerrar o acesso móvel."); }
    finally { setBusy(false); }
  };

  const createPairing = async () => {
    setBusy(true); setError(""); setNotice("");
    try {
      const payload = await api<MobilePairingPayload>("/api/mobile/lan/pairing", { body: { deviceLabel: "Meu celular" } });
      setPairing(payload);
      setQrImage(await QRCode.toDataURL(JSON.stringify(payload), { errorCorrectionLevel: "M", margin: 1, width: 260, color: { dark: "#163f35", light: "#ffffff" } }));
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Não foi possível gerar o pareamento."); }
    finally { setBusy(false); }
  };

  const revoke = async (device: Device) => {
    if (!window.confirm(`Revogar o acesso de “${device.label}”?`)) return;
    setBusy(true); setError(""); setNotice("");
    try {
      await api(`/api/mobile/devices/${encodeURIComponent(device.id)}/revoke`, { method: "POST", body: {} });
      await refresh();
      setNotice(`Acesso de “${device.label}” revogado.`);
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Não foi possível revogar o aparelho."); }
    finally { setBusy(false); }
  };

  if (isNativeApp()) return null;
  return (
    <div className="mobile-sharing">
      <div className="section-heading">
        <div><h2>Acesso pelo celular</h2><p>Conecte um Android à mesma casa por uma rede privada local ou pela tailnet Tailscale. Os dados continuam no computador.</p></div>
      </div>
      <div className="mobile-sharing__card">
        <div className="mobile-sharing__status">
          <span className={`mobile-sharing__status-icon${status.running ? " is-online" : ""}`}>{status.running ? <Wifi size={18} /> : <WifiOff size={18} />}</span>
          <div><strong>{status.running ? "Acesso disponível" : "Acesso desligado"}</strong><p>{status.running && status.address ? `Endereço do computador: ${status.address}:${status.port}` : "Ative para parear o celular com esta casa."}</p></div>
        </div>
        {status.running ? <Button variant="secondary" busy={busy} onClick={() => void stop()}>Desativar acesso</Button> : <div className="mobile-sharing__controls"><label htmlFor="mobile-lan-address">Endereço do computador</label><select id="mobile-lan-address" value={selectedAddress} onChange={(event) => setSelectedAddress(event.target.value)} disabled={busy || interfaces.length === 0}><option value="">Selecione um endereço</option>{interfaces.map((item) => <option key={item.address} value={item.address}>{item.name} · {item.address}</option>)}</select><Button busy={busy} disabled={!selectedAddress} onClick={() => void start()}><Wifi size={16} />Ativar neste endereço</Button>{interfaces.length === 0 && <p className="form-hint">Conecte o computador a uma rede privada Wi‑Fi/Ethernet ou deixe o Tailscale ativo para habilitar o pareamento.</p>}</div>}
        {status.running && <div className="mobile-sharing__pair"><div><strong>Parear aparelho</strong><p>O QR vale por dois minutos e só pode ser usado uma vez.</p></div><Button variant="secondary" busy={busy} onClick={() => void createPairing()}><Plus size={16} />Gerar QR</Button></div>}
        {pairing && qrImage && <div className="mobile-sharing__qr"><img src={qrImage} alt="QR de pareamento temporário do OurHome" /><div><strong>Leia este QR no Android</strong><p>Use-o antes de {new Date(pairing.expiresAt).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" })}. Depois, gere outro se necessário.</p><button type="button" className="text-action" onClick={() => { void navigator.clipboard.writeText(JSON.stringify(pairing)); setNotice("Conteúdo do pareamento copiado."); }}><Copy size={14} />Copiar conteúdo</button></div></div>}
      </div>
      <div className="mobile-sharing__security"><ShieldCheck size={17} /><p>O acesso usa HTTPS com certificado pareado. Cada aparelho recebe uma chave revogável; o seletor de moradores continua servindo apenas para identificar quem fez cada ação.</p></div>
      <section className="mobile-sharing__devices" aria-labelledby="mobile-devices-heading">
        <div className="mobile-sharing__devices-heading"><div><h3 id="mobile-devices-heading">Aparelhos pareados</h3><p>Revogue o acesso de um aparelho a qualquer momento.</p></div><button type="button" className="icon-button" aria-label="Atualizar aparelhos" onClick={() => void refresh()}><RefreshCw size={16} /></button></div>
        {devices.length === 0 ? <p className="empty-line">Nenhum aparelho pareado.</p> : <ul>{devices.map((device) => <li key={device.id} className={device.revokedAt ? "is-revoked" : ""}><span className="mobile-sharing__device-icon"><Smartphone size={17} /></span><span className="mobile-sharing__device-info"><strong>{device.label}</strong><small>{device.revokedAt ? `Acesso revogado em ${new Date(device.revokedAt).toLocaleDateString("pt-BR")}` : `Pareado em ${new Date(device.createdAt).toLocaleDateString("pt-BR")}`}</small></span>{!device.revokedAt && <button type="button" className="text-action" disabled={busy} onClick={() => void revoke(device)}>Revogar</button>}</li>)}</ul>}
      </section>
      {(error || notice) && <p className={error ? "form-error" : "success-note"} role={error ? "alert" : "status"}>{error || <><Check size={15} />{notice}</>}</p>}
      <p className="mobile-sharing__footer"><Laptop size={15} />Este acesso não usa internet externa. O computador e o celular precisam ter uma rota privada entre si, por rede local ou Tailscale.</p>
    </div>
  );
}
