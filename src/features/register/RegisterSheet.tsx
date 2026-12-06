import { useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router";
import { useQueryClient } from "@tanstack/react-query";
import {
  ArrowDownLeft,
  CalendarDays,
  CircleAlert,
  ClipboardList,
  Package,
  ShoppingBasket,
  Wallet,
  X,
} from "lucide-react";
import { useTranslation } from "react-i18next";
import { api } from "../../lib/api";
import type { CashEntryDto, CashEntryInput } from "../../../shared/finance";
import { apiErrorMessage } from "../../i18n/errors";
import { getAppLocale } from "../../i18n";
import { todayInTimezone } from "../../lib/format";
import { useCatalog, useLocalContext } from "../local-context/hooks";
import { Button } from "../../components/ui/Button";
import { parseCashAmountCents } from "./parse-money";
import "./register.css";

type Member = { id: string; name: string };
type Direction = "in" | "out";

export function RegisterSheet({
  members,
  activeMemberId,
  onClose,
}: {
  members: Member[];
  activeMemberId: string;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const client = useQueryClient();
  const localContext = useLocalContext();
  const timezone = localContext.data?.context?.timezone ?? "America/Sao_Paulo";
  const { data: catalog = [] } = useCatalog();
  const closeRef = useRef<HTMLButtonElement>(null);
  const previousFocus = useRef<HTMLElement | null>(
    document.activeElement as HTMLElement | null,
  );
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  const [direction, setDirection] = useState<Direction | null>(null);
  const [title, setTitle] = useState("");
  const [amount, setAmount] = useState("");
  const [occurredOn, setOccurredOn] = useState(() => todayInTimezone(timezone));
  const [dateEdited, setDateEdited] = useState(false);
  const [memberId, setMemberId] = useState(activeMemberId);
  const [categoryId, setCategoryId] = useState("");
  const [paymentMethodId, setPaymentMethodId] = useState("");
  const categories = catalog.filter(
    (item) => item.kind === "category" && !item.archivedAt,
  );
  const directMethods = catalog.filter(
    (item) =>
      item.kind === "payment_method" &&
      !item.archivedAt &&
      (item.paymentMode === "direct" || item.paymentMode == null),
  );
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const idempotency = useRef<{ signature: string; key: string } | null>(null);
  useEffect(() => {
    const restoreFocus = previousFocus.current;
    closeRef.current?.focus();
    const keydown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        if (!busyRef.current) onCloseRef.current();
        return;
      }
      if (event.key !== "Tab") return;
      const dialog = closeRef.current?.closest("[role=dialog]");
      const controls = dialog?.querySelectorAll<HTMLElement>(
        'button:not([disabled]), input:not([disabled]), select:not([disabled]), [href], [tabindex]:not([tabindex="-1"])',
      );
      if (!controls?.length) return;
      const first = controls[0];
      const last = controls[controls.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };
    window.addEventListener("keydown", keydown);
    return () => {
      window.removeEventListener("keydown", keydown);
      restoreFocus?.focus();
    };
  }, []);
  useEffect(() => {
    if (!dateEdited) setOccurredOn(todayInTimezone(timezone));
  }, [dateEdited, timezone]);
  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (busyRef.current || !direction) return;
    const amountCents = parseCashAmountCents(amount);
    if (!title.trim() || amountCents == null) {
      setError(t("register.validation"));
      return;
    }
    busyRef.current = true;
    setBusy(true);
    setError("");
    try {
      const body: CashEntryInput = {
        direction,
        title: title.trim(),
        amountCents,
        occurredOn,
        memberId: memberId || undefined,
        categoryId: categoryId || undefined,
        paymentMethodId: paymentMethodId || undefined,
      };
      const signature = JSON.stringify(body);
      if (!idempotency.current || idempotency.current.signature !== signature) {
        idempotency.current = { signature, key: crypto.randomUUID() };
      }
      const result = await api<CashEntryDto>("/api/finance/cash-entries", {
        method: "POST",
        headers: { "idempotency-key": idempotency.current.key },
        body,
      });
      await Promise.all([
        client.invalidateQueries({ queryKey: ["finance"] }),
        client.invalidateQueries({ queryKey: ["history"] }),
        client.invalidateQueries({ queryKey: ["reports"] }),
      ]);
      onClose();
      navigate(`/historico?registro=${encodeURIComponent(result.id)}`, {
        state: { savedRegistration: result.id },
      });
    } catch (cause) {
      const code = (cause as { code?: unknown } | null)?.code;
      const message = typeof code === "string" ? apiErrorMessage(code) : "";
      setError(message && message !== apiErrorMessage(undefined) ? message : t("register.error"));
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  };
  return (
    <div
      className="register-backdrop quick-register-backdrop"
      onMouseDown={(event) => {
        if (!busy && event.target === event.currentTarget) onClose();
      }}
    >
      <section
        className="register-sheet quick-register-sheet"
        role="dialog"
        aria-modal="true"
        aria-labelledby="register-heading"
      >
        <header className="register-heading">
          <h2 id="register-heading">{t("register.title")}</h2>
          <button
            ref={closeRef}
            type="button"
            className="icon-button"
            aria-label={t("register.close")}
            disabled={busy}
            onClick={onClose}
          >
            <X size={20} />
          </button>
        </header>
        {!direction ? (
          <div className="register-options">
            <button
              type="button"
              onClick={() => setDirection("out")}
            >
              <ShoppingBasket size={20} />
              <span>
                <strong>{t("register.expense")}</strong>
                <small>{t("register.expenseHint")}</small>
              </span>
            </button>
            <button
              type="button"
              onClick={() => setDirection("in")}
            >
              <ArrowDownLeft size={20} />
              <span>
                <strong>{t("register.income")}</strong>
                <small>{t("register.incomeHint")}</small>
              </span>
            </button>
            <button
              type="button"
              onClick={() => {
                onClose();
                navigate("/compras?action=nova");
              }}
            >
              <ShoppingBasket size={20} />
              <span>
                <strong>{t("register.purchase")}</strong>
                <small>{t("register.shoppingHint")}</small>
              </span>
            </button>
            <button
              type="button"
              onClick={() => {
                onClose();
                navigate("/estoque?action=consume");
              }}
            >
              <Package size={20} />
              <span>
                <strong>{t("register.consume")}</strong>
                <small>{t("register.consumeHint")}</small>
              </span>
            </button>
            <button
              type="button"
              onClick={() => {
                onClose();
                navigate("/estoque?action=loss");
              }}
            >
              <Package size={20} />
              <span>
                <strong>{t("register.loss")}</strong>
                <small>{t("register.consumeHint")}</small>
              </span>
            </button>
            <button
              type="button"
              onClick={() => {
                onClose();
                navigate("/faltas?action=registrar");
              }}
            >
              <CircleAlert size={20} />
              <span>
                <strong>{t("register.shortage")}</strong>
                <small>{t("register.shortageHint")}</small>
              </span>
            </button>
            <button
              type="button"
              onClick={() => {
                onClose();
                navigate("/tarefas?action=novo");
              }}
            >
              <ClipboardList size={20} />
              <span>
                <strong>{t("register.task")}</strong>
                <small>{t("register.tasksHint")}</small>
              </span>
            </button>
            <button
              type="button"
              onClick={() => {
                onClose();
                navigate("/tarefas?action=atividade");
              }}
            >
              <ClipboardList size={20} />
              <span>
                <strong>{t("register.activity")}</strong>
                <small>{t("register.activityHint")}</small>
              </span>
            </button>
            <button
              type="button"
              onClick={() => {
                onClose();
                navigate("/contas?action=nova&status=abertas");
              }}
            >
              <Wallet size={20} />
              <span>
                <strong>{t("register.payBill")}</strong>
                <small>{t("register.billsHint")}</small>
              </span>
            </button>
          </div>
        ) : (
          <form className="register-form" onSubmit={submit}>
            <button
              type="button"
              className="register-back"
              disabled={busy}
              onClick={() => setDirection(null)}
            >
              ‹ {t("register.back")}
            </button>
            <fieldset className="register-fieldset" disabled={busy}>
              <div className="register-form-grid">
                <label>
                  {t("register.what")}
                  <select
                    value={direction}
                    onChange={(e) => setDirection(e.target.value as Direction)}
                  >
                    <option value="out">{t("register.expense")}</option>
                    <option value="in">{t("register.income")}</option>
                  </select>
                </label>
                <label>
                  {t("register.description")}
                  <input
                    autoFocus
                    required
                    maxLength={160}
                    value={title}
                    onChange={(e) => setTitle(e.target.value)}
                  />
                </label>
                <label>
                  {t("register.amount")}
                  <input
                    required
                    inputMode="decimal"
                    value={amount}
                    onChange={(e) => setAmount(e.target.value)}
                    placeholder={getAppLocale() === "pt-BR" ? "0,00" : "0.00"}
                  />
                </label>
                <label>
                  {t("register.date")}
                  <span className="register-input-icon">
                    <CalendarDays size={16} />
                    <input
                      type="date"
                      value={occurredOn}
                      onChange={(e) => {
                        setDateEdited(true);
                        setOccurredOn(e.target.value);
                      }}
                      required
                    />
                  </span>
                </label>
                <label>
                  {t("member.responsible")}
                  <select
                    value={memberId}
                    onChange={(e) => setMemberId(e.target.value)}
                  >
                    {members.map((member) => (
                      <option key={member.id} value={member.id}>
                        {member.name}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  {t("register.category")}
                  <select
                    value={categoryId}
                    onChange={(e) => setCategoryId(e.target.value)}
                  >
                    <option value="">{t("register.optional")}</option>
                    {categories.map((item) => (
                      <option key={item.id} value={item.id}>
                        {item.name}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  {t("register.paymentMethod")}
                  <select
                    value={paymentMethodId}
                    onChange={(e) => setPaymentMethodId(e.target.value)}
                  >
                    <option value="">{t("register.optional")}</option>
                    {directMethods.map((item) => (
                      <option key={item.id} value={item.id}>
                        {item.name}
                      </option>
                    ))}
                  </select>
                </label>
              </div>
            </fieldset>
            {error && (
              <p role="alert" className="register-error">
                {error}
              </p>
            )}
            <footer>
              <Button
                type="button"
                variant="secondary"
                disabled={busy}
                onClick={() => setDirection(null)}
              >
                {t("register.back")}
              </Button>
              <Button type="submit" busy={busy}>
                {t("register.save")}
              </Button>
            </footer>
          </form>
        )}
      </section>
    </div>
  );
}
