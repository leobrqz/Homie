import { useTranslation } from "react-i18next";
import { getAppLocale, tr } from "../../i18n";
import { localizedErrorMessage } from "../../i18n/errors";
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
  useTranslation();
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
      if (active) setError(localizedErrorMessage(cause));
    });
    return () => { active = false; };
  }, []);

  const start = async () => {
    setBusy(true); setError(""); setNotice(""); setPairing(null); setQrImage("");
    try {
      await api("/api/mobile/lan/start", { body: { address: selectedAddress } });
      await refresh();
      setNotice(tr("sharing.availableNotice", "mobile"));
    } catch (cause) { setError(localizedErrorMessage(cause)); }
    finally { setBusy(false); }
  };

  const stop = async () => {
    setBusy(true); setError(""); setNotice(""); setPairing(null); setQrImage("");
    try {
      await api("/api/mobile/lan/stop", { body: {} });
      await refresh();
      setNotice(tr("sharing.stoppedNotice", "mobile"));
    } catch (cause) { setError(localizedErrorMessage(cause)); }
    finally { setBusy(false); }
  };

  const createPairing = async () => {
    setBusy(true); setError(""); setNotice("");
    try {
      const payload = await api<MobilePairingPayload>("/api/mobile/lan/pairing", { body: { deviceLabel: tr("pair.deviceDefault", "mobile") } });
      setPairing(payload);
      setQrImage(await QRCode.toDataURL(JSON.stringify(payload), { errorCorrectionLevel: "M", margin: 1, width: 260, color: { dark: "#163f35", light: "#ffffff" } }));
    } catch (cause) { setError(localizedErrorMessage(cause)); }
    finally { setBusy(false); }
  };

  const revoke = async (device: Device) => {
    if (!window.confirm(tr("sharing.confirmRevoke", "mobile", { label: device.label }))) return;
    setBusy(true); setError(""); setNotice("");
    try {
      await api(`/api/mobile/devices/${encodeURIComponent(device.id)}/revoke`, { method: "POST", body: {} });
      await refresh();
      setNotice(tr("sharing.revokedNotice", "mobile", { label: device.label }));
    } catch (cause) { setError(localizedErrorMessage(cause)); }
    finally { setBusy(false); }
  };

  if (isNativeApp()) return null;
  return (
    <div className="mobile-sharing">
      <div className="section-heading">
        <div><h2>{tr("mobile.mobile.access", "mobile")}</h2><p>{tr("mobile.connect.an.android.device.to.the.same.home.via.a.local.private.network", "mobile")}</p></div>
      </div>
      <div className="mobile-sharing__card">
        <div className="mobile-sharing__status">
          <span className={`mobile-sharing__status-icon${status.running ? " is-online" : ""}`}>{status.running ? <Wifi size={18} /> : <WifiOff size={18} />}</span>
          <div><strong>{status.running ? tr("sharing.availableTitle", "mobile") : tr("sharing.offTitle", "mobile")}</strong><p>{status.running && status.address ? tr("sharing.computerAddress", "mobile", { address: status.address, port: status.port }) : tr("sharing.enablePrompt", "mobile")}</p></div>
        </div>
        {status.running ? <Button variant="secondary" busy={busy} onClick={() => void stop()}>{tr("mobile.disable.access", "mobile")}</Button> : <div className="mobile-sharing__controls"><label htmlFor="mobile-lan-address">{tr("mobile.computer.address", "mobile")}</label><select id="mobile-lan-address" value={selectedAddress} onChange={(event) => setSelectedAddress(event.target.value)} disabled={busy || interfaces.length === 0}><option value="">{tr("mobile.select.an.address", "mobile")}</option>{interfaces.map((item) => <option key={item.address} value={item.address}>{item.name} {tr("mobile.message", "mobile")} {item.address}</option>)}</select><Button busy={busy} disabled={!selectedAddress} onClick={() => void start()}><Wifi size={16} />{tr("mobile.enable.at.this.address", "mobile")}</Button>{interfaces.length === 0 && <p className="form-hint">{tr("mobile.connect.the.computer.to.a.private.wi.fi.ethernet.network.or.leave.tail", "mobile")}</p>}</div>}
        {status.running && <div className="mobile-sharing__pair"><div><strong>{tr("mobile.pair.device", "mobile")}</strong><p>{tr("mobile.the.qr.code.is.valid.for.two.minutes.and.can.only.be.used.once", "mobile")}</p></div><Button variant="secondary" busy={busy} onClick={() => void createPairing()}><Plus size={16} />{tr("mobile.generate.qr.code", "mobile")}</Button></div>}
        {pairing && qrImage && <div className="mobile-sharing__qr"><img src={qrImage} alt={tr("mobile.ourhome.temporary.pairing.qr.code", "mobile")} /><div><strong>{tr("mobile.scan.this.qr.code.on.android", "mobile")}</strong><p>{tr("mobile.use.it.before", "mobile")} {new Date(pairing.expiresAt).toLocaleTimeString(getAppLocale(), { hour: "2-digit", minute: "2-digit" })}{tr("mobile.then.generate.another.one.if.necessary", "mobile")}</p><button type="button" className="text-action" onClick={() => { void navigator.clipboard.writeText(JSON.stringify(pairing)); setNotice(tr("sharing.qrCopied", "mobile")); }}><Copy size={14} />{tr("mobile.content", "mobile")}</button></div></div>}
      </div>
      <div className="mobile-sharing__security"><ShieldCheck size={17} /><p>{tr("mobile.access.uses.https.with.a.paired.certificate.each.device.receives.a.rev", "mobile")}</p></div>
      <section className="mobile-sharing__devices" aria-labelledby="mobile-devices-heading">
        <div className="mobile-sharing__devices-heading"><div><h3 id="mobile-devices-heading">{tr("mobile.paired.devices", "mobile")}</h3><p>{tr("mobile.revoke.a.device.s.access.at.any.time", "mobile")}</p></div><button type="button" className="icon-button" aria-label={tr("mobile.update.devices", "mobile")} onClick={() => void refresh()}><RefreshCw size={16} /></button></div>
        {devices.length === 0 ? <p className="empty-line">{tr("mobile.no.paired.devices", "mobile")}</p> : <ul>{devices.map((device) => <li key={device.id} className={device.revokedAt ? "is-revoked" : ""}><span className="mobile-sharing__device-icon"><Smartphone size={17} /></span><span className="mobile-sharing__device-info"><strong>{device.label}</strong><small>{device.revokedAt ? tr("sharing.revokedOn", "mobile", { date: new Date(device.revokedAt).toLocaleDateString(getAppLocale()) }) : tr("sharing.pairedOn", "mobile", { date: new Date(device.createdAt).toLocaleDateString(getAppLocale()) })}</small></span>{!device.revokedAt && <button type="button" className="text-action" disabled={busy} onClick={() => void revoke(device)}>{tr("mobile.revoke", "mobile")}</button>}</li>)}</ul>}
      </section>
      {(error || notice) && <p className={error ? "form-error" : "success-note"} role={error ? "alert" : "status"}>{error || <><Check size={15} />{notice}</>}</p>}
      <p className="mobile-sharing__footer"><Laptop size={15} />{tr("mobile.this.access.does.not.use.external.internet.the.computer.and.the.mobile", "mobile")}</p>
    </div>
  );
}
