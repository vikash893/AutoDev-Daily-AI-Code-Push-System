import { z } from "zod";

export const runSchema = z.object({
  projectId: z.string().min(1),
  taskId: z.string().min(1),
  status: z.enum(["queued", "running", "succeeded", "failed"]),
});
