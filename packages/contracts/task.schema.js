import { z } from "zod";

export const taskSchema = z.object({
  title: z.string().trim().min(1).max(200),
  description: z.string().trim().min(1).max(10000),
  status: z.enum(["backlog", "todo", "in_progress", "done"]).default("backlog"),
});
