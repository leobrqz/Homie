import { useCallback, useEffect, useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { Download, Paperclip, Trash2, Upload } from "lucide-react";
import type { ReceiptDto, ReceiptScope } from "../../../shared/receipts";
import { api, apiBinary } from "../../lib/api";
import { localizedErrorMessage } from "../../i18n/errors";
import { formatReceiptSize } from "./format";
import "./receipts.css";

type Props = { scope: ReceiptScope; recordId: string };

export function ReceiptPanel({ scope, recordId }: Props) {
  const { t } = useTranslation("receipts");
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
      setError(t("loadError"));
    } finally {
      setLoading(false);
    }
  }, [recordId, scope, t]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const upload = async (file?: File) => {
    setNotice("");
    setError("");
    if (!file) return;
    if (file.size > 10 * 1024 * 1024) {
      setError(t("fileTooLarge"));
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
      setNotice(t("uploaded"));
      await refresh();
    } catch (cause) {
      setError(cause instanceof Error ? localizedErrorMessage(cause) : t("uploadError"));
    } finally {
      setBusy(false);
    }
  };

  const remove = async (row: ReceiptDto) => {
    if (!window.confirm(t("removeConfirm", { fileName: row.fileName }))) return;
    setError("");
    setNotice("");
    try {
      await api(
        `/api/receipts/${scope}/${encodeURIComponent(recordId)}/${encodeURIComponent(row.id)}`,
        { method: "DELETE" },
      );
      setNotice(t("removed"));
      await refresh();
    } catch (cause) {
      setError(cause instanceof Error ? localizedErrorMessage(cause) : t("removeError"));
    }
  };

  const download = async (row: ReceiptDto) => {
    setError("");
    try {
      const blob = await apiBinary(
        `/api/receipts/${scope}/${encodeURIComponent(recordId)}/${encodeURIComponent(row.id)}/download`,
      );
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = row.fileName;
      anchor.click();
      URL.revokeObjectURL(url);
    } catch (cause) {
      setError(cause instanceof Error ? localizedErrorMessage(cause) : t("downloadError"));
    }
  };

  return (
    <section className="receipt-panel" aria-labelledby={`${inputId}-heading`}>
      <div className="receipt-panel__heading">
        <div>
          <h3 id={`${inputId}-heading`}>{t("title")}</h3>
          <p>{t("fileGuidance")}</p>
        </div>
        <label
          className={`receipt-panel__choose${busy ? " is-disabled" : ""}`}
          htmlFor={inputId}
        >
          <Upload size={16} aria-hidden="true" />
          {busy ? t("uploading") : t("attachFile")}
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
        {error && <p className="receipt-panel__error" role="alert">{error}</p>}
        {notice && <p className="receipt-panel__notice" role="status">{notice}</p>}
      </div>
      {loading ? (
        <p className="receipt-panel__muted" role="status">{t("loading")}</p>
      ) : rows.length === 0 ? (
        <p className="receipt-panel__empty">
          <Paperclip size={17} aria-hidden="true" />
          {t("empty")}
        </p>
      ) : (
        <ul className="receipt-panel__list" aria-label={t("listLabel")}>
          {rows.map((row) => (
            <li key={row.id}>
              <div className="receipt-panel__file">
                <Paperclip size={17} aria-hidden="true" />
                <div>
                  <span>{row.fileName}</span>
                  <small>
                    {t("fileMetadata", {
                      size: formatReceiptSize(row.sizeBytes),
                      type: row.mimeType.split("/")[1]?.toUpperCase(),
                    })}
                  </small>
                </div>
              </div>
              <div className="receipt-panel__actions">
                <button
                  type="button"
                  onClick={() => void download(row)}
                  aria-label={t("downloadNamed", { fileName: row.fileName })}
                >
                  <Download size={16} aria-hidden="true" />
                  <span>{t("download")}</span>
                </button>
                <button
                  type="button"
                  onClick={() => void remove(row)}
                  aria-label={t("removeNamed", { fileName: row.fileName })}
                >
                  <Trash2 size={16} aria-hidden="true" />
                  <span>{t("remove")}</span>
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
