import { useQuery } from "@tanstack/react-query";
import { api } from "../../lib/api";
import type { FinanceData } from "./types";

export const financeKey = ["finance"] as const;

export function useFinance() {
  return useQuery({
    queryKey: financeKey,
    queryFn: () => api<FinanceData>("/api/finance"),
  });
}
