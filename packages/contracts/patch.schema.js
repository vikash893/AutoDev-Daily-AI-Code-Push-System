import { z } from "zod";

export const patchSchema = z.object({
  patch: z.string().min(1),
  summary: z.string().trim().min(1).max(1000),
});
