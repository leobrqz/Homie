import { useCallback, useEffect, useId, useState } from "react";
import { Download, Paperclip, Trash2, Upload } from "lucide-react";
import type { ReceiptDto, ReceiptScope } from "../../../shared/receipts";
import { api } from "../../lib/api";
import "./receipts.css";

type Props = { scope: ReceiptScope; recordId: string };
const readableSize = (bytes: number) =>
  bytes < 1024 * 1024
    ? `${Math.max(1, Math.round(bytes / 1024))} KB`
    : `${(bytes / (1024 * 1024)).toFixed(1)} MB`;

export function ReceiptPanel({ scope, recordId }: Props) {
  const inputId = useId();
  const [rows, setRows] = useState<ReceiptDto[]>([]);
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const refresh = useCallback(async () => {
    setLoading(true);
    try {
      setRows(
        await api<ReceiptDto[]>(
          `/api/receipts/${scope}/${encodeURIComponent(recordId)}`,
        ),
      );
      setError("");
    } catch {
      setError("Não foi possível carregar os comprovantes. Tente novamente.");
    } finally {
      setLoading(false);
    }
  }, [scope, recordId]);
  useEffect(() => {
    void refresh();
  }, [refresh]);
  const upload = async (file?: File) => {
    setNotice("");
    setError("");
    if (!file) return;
    if (file.size > 10 * 1024 * 1024) {
      setError("O arquivo excede o limite de 10 MiB.");
      return;
    }
    const body = new FormData();
    body.append("file", file);
    setBusy(true);
    try {
      await api<ReceiptDto>(
        `/api/receipts/${scope}/${encodeURIComponent(recordId)}`,
        { method: "POST", body },
      );
      setNotice("Comprovante anexado.");
      await refresh();
    } catch (cause) {
      setError(
        cause instanceof Error
          ? cause.message
          : "Não foi possível anexar o comprovante.",
      );
    } finally {
      setBusy(false);
    }
  };
  const remove = async (row: ReceiptDto) => {
    if (!window.confirm(`Retirar “${row.fileName}” deste registro?`)) return;
    setError("");
    setNotice("");
    try {
      await api(
        `/api/receipts/${scope}/${encodeURIComponent(recordId)}/${encodeURIComponent(row.id)}`,
        { method: "DELETE" },
      );
      setNotice("Comprovante retirado.");
      await refresh();
    } catch (cause) {
      setError(
        cause instanceof Error
          ? cause.message
          : "Não foi possível retirar o comprovante.",
      );
    }
  };
  const download = async (row: ReceiptDto) => {
    setError("");
    try {
      const response = await fetch(
        `/api/receipts/${scope}/${encodeURIComponent(recordId)}/${encodeURIComponent(row.id)}/download`,
        { credentials: "same-origin" },
      );
      if (!response.ok)
        throw new Error(
          "Comprovante indisponível. Atualize a lista e tente novamente.",
        );
      const blob = await response.blob(),
        url = URL.createObjectURL(blob),
        anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = row.fileName;
      anchor.click();
      URL.revokeObjectURL(url);
    } catch (cause) {
      setError(
        cause instanceof Error
          ? cause.message
          : "Não foi possível baixar o comprovante.",
      );
    }
  };
  return (
    <section className="receipt-panel" aria-labelledby={`${inputId}-heading`}>
      <div className="receipt-panel__heading">
        <div>
          <h3 id={`${inputId}-heading`}>Comprovantes</h3>
          <p>PDF ou imagem · até 10 MiB por arquivo</p>
        </div>
        <label
          className={`receipt-panel__choose${busy ? " is-disabled" : ""}`}
          htmlFor={inputId}
        >
          <Upload size={16} aria-hidden="true" />
          {busy ? "Enviando…" : "Anexar arquivo"}
        </label>
        <input
          id={inputId}
          type="file"
          accept="application/pdf,image/jpeg,image/png,image/webp,.pdf,.jpg,.jpeg,.png,.webp"
          disabled={busy}
          onChange={(event) => {
            void upload(event.currentTarget.files?.[0]);
            event.currentTarget.value = "";
          }}
        />
      </div>
      <div className="receipt-panel__status" aria-live="polite">
        {error && (
          <p className="receipt-panel__error" role="alert">
            {error}
          </p>
        )}
        {notice && <p className="receipt-panel__notice">{notice}</p>}
      </div>
      {loading ? (
        <p className="receipt-panel__muted">Carregando comprovantes…</p>
      ) : rows.length === 0 ? (
        <p className="receipt-panel__empty">
          <Paperclip size={17} aria-hidden="true" />
          Nenhum comprovante anexado.
        </p>
      ) : (
        <ul className="receipt-panel__list">
          {rows.map((row) => (
            <li key={row.id}>
              <div className="receipt-panel__file">
                <Paperclip size={17} aria-hidden="true" />
                <div>
                  <span>{row.fileName}</span>
                  <small>
                    {readableSize(row.sizeBytes)} ·{" "}
                    {row.mimeType.split("/")[1]?.toUpperCase()}
                  </small>
                </div>
              </div>
              <div className="receipt-panel__actions">
                <button
                  type="button"
                  onClick={() => void download(row)}
                  aria-label={`Baixar ${row.fileName}`}
                >
                  <Download size={16} aria-hidden="true" />
                  <span>Baixar</span>
                </button>
                <button
                  type="button"
                  onClick={() => void remove(row)}
                  aria-label={`Retirar ${row.fileName}`}
                >
                  <Trash2 size={16} aria-hidden="true" />
                  <span>Retirar</span>
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
