import { useTranslation } from "react-i18next";
import { tr } from "../../i18n";
import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { ArrowRight } from "lucide-react";
import type { LocalContextResponse } from "../../../shared/core";
import { api, setActiveMemberId, type ApiError } from "../../lib/api";
import { Button } from "../../components/ui/Button";
import { Field, Input } from "../../components/ui/Field";
import { LanguageSwitcher } from "../../components/LanguageSwitcher";
import { readSavedLanguage } from "../../i18n";

export function Brand() {
  useTranslation();
  return <div className="brand"><span className="brand-mark" aria-hidden="true"><svg viewBox="0 0 24 24" focusable="false"><path fillRule="evenodd" d="M5 21V10a7 7 0 0 1 14 0v11H5zm5 0V10a2 2 0 0 1 4 0v11h-4z" /></svg></span><span>{tr("setup.ourhome", "setup")}</span></div>;
}

export function LocalSetup() {
  useTranslation();
  const [errorText, setErrorText] = useState("");
  const [busy, setBusy] = useState(false);
  const queryClient = useQueryClient();
  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setErrorText("");
    const form = new FormData(event.currentTarget);
    try {
      const result = await api<LocalContextResponse>("/api/setup", {
        body: {
          householdName: form.get("householdName"),
          memberName: form.get("memberName"),
          timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
          locale: readSavedLanguage(),
        },
      });
      if (result.context) setActiveMemberId(result.context.memberId);
      await queryClient.invalidateQueries({ queryKey: ["local-context"] });
    } catch (error) {
      setErrorText((error as ApiError).message);
    } finally {
      setBusy(false);
    }
  }
  return <main className="setup-shell"><section className="setup-card"><Brand /><h1>{tr("setup.set.up.home", "setup")}</h1><p className="muted">{tr("setup.enter.the.name.of.the.household.and.register.the.first.person.responsi", "setup")}</p><form onSubmit={submit} className="stack"><Field label={tr("setup.householdName", "setup")}><Input name="householdName" autoComplete="organization" required placeholder={tr("setup.householdExample", "setup")} /></Field><Field label={tr("setup.firstResidentName", "setup")}><Input name="memberName" autoComplete="name" required placeholder={tr("setup.residentNameHint", "setup")} /></Field>{errorText && <p className="form-error" role="alert">{errorText}</p>}<Button type="submit" busy={busy} className="full">{tr("setup.createHome", "setup")} <ArrowRight size={16} /></Button></form><LanguageSwitcher /></section></main>;
}
