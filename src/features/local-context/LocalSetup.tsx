import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { ArrowRight, House } from "lucide-react";
import type { LocalContextResponse } from "../../../shared/core";
import { api, setActiveMemberId, type ApiError } from "../../lib/api";
import { Button } from "../../components/ui/Button";
import { Field, Input } from "../../components/ui/Field";

export function Brand() {
  return <div className="brand"><span className="brand-mark"><House size={19} strokeWidth={2.2} /></span><span>OurHome</span></div>;
}

export function LocalSetup() {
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
  return <main className="setup-shell"><section className="setup-card"><Brand /><h1>Configurar casa</h1><p className="muted">Informe o nome da casa e cadastre a primeira pessoa responsável pelos registros.</p><form onSubmit={submit} className="stack"><Field label="Nome da casa"><Input name="householdName" autoComplete="organization" required placeholder="Ex.: Casa da Vila" /></Field><Field label="Nome do primeiro morador"><Input name="memberName" autoComplete="name" required placeholder="Como as pessoas vão chamar essa pessoa" /></Field>{errorText && <p className="form-error" role="alert">{errorText}</p>}<Button type="submit" busy={busy} className="full">Criar casa <ArrowRight size={16} /></Button></form></section></main>;
}
