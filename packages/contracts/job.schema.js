import { z } from "zod";

export const jobSchema = z.object({
  runId: z.string().min(1),
  attempt: z.number().int().positive().default(1),
});
