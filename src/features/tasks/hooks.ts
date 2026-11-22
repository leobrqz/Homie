import { useQuery } from "@tanstack/react-query";
import { api } from "../../lib/api";
import type { TasksData } from "../../../shared/tasks";

export const tasksKey = ["tasks"] as const;
export function useTasks() {
  return useQuery({
    queryKey: tasksKey,
    queryFn: () => api<TasksData>("/api/tasks"),
  });
}
