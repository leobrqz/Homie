import { useEffect, useRef, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { ArrowRight, LoaderCircle } from "lucide-react";
import { pantryKey } from "../pantry/hooks";
import { createQuickShopping } from "./quick-shopping-capture-contract";

export function QuickShoppingCapture() {
  const { t } = useTranslation("home");
  const [name, setName] = useState("");
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const inputRef = useRef<HTMLInputElement>(null);
  const client = useQueryClient();
  const add = useMutation({ mutationFn: (description: string) => createQuickShopping(description), onSuccess: async () => { await client.invalidateQueries({ queryKey: pantryKey }); } });
  useEffect(() => { if ((notice || error) && !add.isPending) inputRef.current?.focus(); }, [notice, error, add.isPending]);
  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault(); const description = name.trim(); if (!description || add.isPending) return;
    setNotice(""); setError("");
    try { await add.mutateAsync(description); setName(""); setNotice(t("quickShopping.success")); }
    catch (caught) { setError(caught instanceof Error ? caught.message : t("quickShopping.error")); }
  }
  return <section className="quick-shopping" aria-labelledby="quick-shopping-title">
    <div className="quick-shopping-heading"><h2 id="quick-shopping-title">{t("quickShopping.title")}</h2><p>{t("quickShopping.description")}</p></div>
    <form className="quick-shopping-form" onSubmit={submit}>
      <label className="sr-only" htmlFor="quick-shopping-name">{t("quickShopping.inputLabel")}</label>
      <input ref={inputRef} id="quick-shopping-name" className="input quick-shopping-input" autoComplete="off" maxLength={300} placeholder={t("quickShopping.placeholder")} value={name} onChange={(event) => { setName(event.target.value); setError(""); setNotice(""); }} disabled={add.isPending}/>
      <button className="button button-primary quick-shopping-submit" type="submit" disabled={!name.trim() || add.isPending}>{add.isPending ? <><LoaderCircle size={16} className="spin" aria-hidden="true"/>{t("quickShopping.adding")}</> : <>{t("quickShopping.addAction")} <ArrowRight size={16} aria-hidden="true"/></>}</button>
    </form>
    <p className="quick-shopping-feedback" role={error ? "alert" : "status"} aria-live={error ? "assertive" : "polite"}>{error || notice}</p>
  </section>;
}
