import { useQuery } from "@tanstack/react-query";
import { api } from "../../lib/api";
import { useCatalog, useMembers, useLocalContext } from "../local-context/hooks";
import type { PantryData } from "./types";

export const pantryKey = ["pantry"] as const;
export function usePantry() {
  return useQuery({
    queryKey: pantryKey,
    queryFn: () => api<PantryData>("/api/pantry"),
  });
}

export function usePantryLookups() {
  const { data: catalog = [] } = useCatalog();
  const { data: members = [] } = useMembers();
  const { data: localContext } = useLocalContext();
  const active = catalog.filter((entry) => !entry.archivedAt);
  const memberName = (id: string | null | undefined) =>
    members.find((member) => member.id === id)?.name ??
    "Morador não identificado";
  const catalogName = (id: string | null | undefined) =>
    catalog.find((entry) => entry.id === id)?.name ?? "Cadastro arquivado";
  return {
    catalog,
    active,
    members: members.filter((member) => !member.archivedAt),
    currentMemberId: localContext?.context?.memberId ?? "",
    memberName,
    catalogName,
  };
}

export function catalogEntries(
  kind: string,
  entries: ReturnType<typeof usePantryLookups>["active"],
) {
  return entries.filter((entry) => entry.kind === kind);
}
