import { z } from "zod";
import { civilDateSchema } from "./dates.js";

export const taskStatusSchema = z.enum(["todo", "doing", "done", "cancelled"]);
export const taskInputSchema = z.object({
  title: z.string().trim().min(1).max(180),
  description: z.string().trim().max(4000).nullable().optional(),
  categoryId: z.string().nullable().optional(),
  priority: z.enum(["low", "normal", "high"]).default("normal"),
  dueOn: civilDateSchema.nullable().optional(),
  assignedMemberId: z.string().nullable().optional(),
  status: taskStatusSchema.optional(),
  alertDays: z.number().int().min(0).max(365).default(0),
});
export const taskCancelInputSchema = z.object({
  reason: z.string().trim().max(500).optional(),
}).default({});
export type TaskCancelInput = z.infer<typeof taskCancelInputSchema>;
export const routineInputSchema = z.object({
  title: z.string().trim().min(1).max(180),
  description: z.string().trim().max(4000).nullable().optional(),
  categoryId: z.string().nullable().optional(),
  priority: z.enum(["low", "normal", "high"]).default("normal"),
  frequency: z.enum(["daily", "weekly", "monthly"]),
  startsOn: civilDateSchema,
  interval: z.number().int().min(1).max(365).default(1),
  dayOfWeek: z.number().int().min(0).max(6).nullable().optional(),
  dueDay: z.number().int().min(1).max(31).nullable().optional(),
  assignedMemberId: z.string().nullable().optional(),
  alertDays: z.number().int().min(0).max(365).default(0),
});
export const activityInputSchema = z.object({
  title: z.string().trim().min(1).max(180),
  description: z.string().trim().max(4000).nullable().optional(),
  categoryId: z.string().nullable().optional(),
  performedByMemberId: z.string().min(1),
  occurredOn: civilDateSchema,
});
export type TaskStatus = z.infer<typeof taskStatusSchema>;
export interface TaskDto {
  id: string;
  title: string;
  description: string | null;
  categoryId: string | null;
  categoryName: string | null;
  priority: "low" | "normal" | "high";
  status: TaskStatus;
  dueOn: string | null;
  assignedMemberId: string | null;
  assignedMemberName: string | null;
  alertDays: number;
  createdAt: string;
  createdByMemberId: string;
  createdByMemberName: string;
  completedByMemberId: string | null;
  completedByMemberName: string | null;
  completedOn: string | null;
  overdue: boolean;
  routineId: string | null;
  periodKey: string | null;
}
export interface RoutineDto {
  id: string;
  title: string;
  description: string | null;
  categoryId: string | null;
  priority: "low" | "normal" | "high";
  frequency: "daily" | "weekly" | "monthly";
  startsOn: string;
  interval: number;
  dayOfWeek: number | null;
  dueDay: number | null;
  assignedMemberId: string | null;
  assignedMemberName?: string | null;
  alertDays: number;
  archivedAt: string | null;
}
export interface ActivityDto {
  id: string;
  taskId: string | null;
  taskTitle: string | null;
  title: string;
  description: string | null;
  categoryId: string | null;
  categoryName: string | null;
  performedByMemberId: string;
  performedByMemberName: string;
  occurredOn: string;
  createdAt: string;
  createdByMemberId: string;
  createdByMemberName: string;
  invalidatedAt: string | null;
}
export interface TasksData {
  tasks: TaskDto[];
  routines: RoutineDto[];
  activities: ActivityDto[];
}
