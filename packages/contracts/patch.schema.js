import { z } from "zod";

const createOperation = z
  .object({
    action: z.literal("create"),
    path: z.string().min(1).max(500),
    content: z.string().max(1_000_000),
  })
  .strict();

const replaceOperation = z
  .object({
    action: z.literal("replace"),
    path: z.string().min(1).max(500),
    content: z.string().max(1_000_000),
    expectedHash: z.string().regex(/^[a-f0-9]{64}$/i),
  })
  .strict();

const editOperation = z
  .object({
    action: z.literal("edit"),
    path: z.string().min(1).max(500),
    search: z.string().min(1).max(1_000_000),
    replace: z.string().max(1_000_000),
  })
  .strict();

export const patchOperationSchema = z.discriminatedUnion("action", [
  createOperation,
  replaceOperation,
  editOperation,
]);

export const patchSchema = z
  .object({
    operations: z.array(patchOperationSchema).min(1).max(20),
    summary: z.string().trim().min(1).max(1000),
  })
  .strict();
