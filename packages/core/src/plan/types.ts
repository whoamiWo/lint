import { z } from 'zod';

export const DiffRowSchema = z.object({ kind: z.enum(['add', 'remove', 'context']), text: z.string() });
export const DiffSummarySchema = z.object({
  added: z.number().int().nonnegative(),
  removed: z.number().int().nonnegative(),
  unchanged: z.number().int().nonnegative(),
  identical: z.boolean(),
  rows: z.array(DiffRowSchema),
});

export const PlanBlockSchema = z.object({
  blockKey: z.string(),
  action: z.enum(['create', 'write', 'noop', 'conflict', 'unknown_baseline', 'missing', 'malformed']),
  currentHash: z.string().nullable(),
  baselineHash: z.string().nullable(),
  nextHash: z.string(),
  diff: DiffSummarySchema,
});

export const PlanClaimSchema = z.object({
  text: z.string(),
  sourcePath: z.string(),
  startLine: z.number().int().positive(),
  endLine: z.number().int().positive(),
});

export const PlanPageSchema = z.object({
  pageKey: z.string(),
  pagePath: z.string(),
  action: z.enum(['create', 'update', 'noop', 'conflict', 'skipped', 'source_removed']),
  reason: z.string().optional(),
  pageHashBefore: z.string().nullable(),
  nextPageText: z.string().nullable(),
  /** 本次生成得到的条目，用于 apply 后落库为 claim。 */
  claims: z.array(PlanClaimSchema).default([]),
  sourcePaths: z.array(z.string()),
  blocks: z.array(PlanBlockSchema),
});

export const CompilePlanSchema = z.object({
  version: z.literal(1),
  id: z.string(),
  createdAt: z.string(),
  inputsHash: z.string().regex(/^[a-f0-9]{64}$/),
  compilerVersion: z.string(),
  provider: z.enum(['local-deterministic', 'openai', 'anthropic', 'ollama']),
  scanned: z.number().int().nonnegative(),
  sourceHashes: z.record(z.string(), z.string()),
  changedSources: z.array(z.object({ path: z.string(), kind: z.enum(['added', 'modified', 'deleted']) })),
  pages: z.array(PlanPageSchema),
  skipped: z.array(z.object({ path: z.string(), reason: z.string() })),
  estimate: z.object({
    inputChars: z.number().int().nonnegative(),
    estimatedTokens: z.number().int().nonnegative(),
    estimatedCostUsd: z.number().nonnegative().nullable(),
    requiresConfirmation: z.boolean(),
  }),
  scope: z.object({ checkedPages: z.number().int().nonnegative(), uncheckedPages: z.number().int().nonnegative(), checkedPageKeys: z.array(z.string()) }),
  warnings: z.array(z.string()),
});

export type CompilePlan = z.infer<typeof CompilePlanSchema>;
export type PlanPage = z.infer<typeof PlanPageSchema>;
export type PlanBlock = z.infer<typeof PlanBlockSchema>;
export type DiffSummary = z.infer<typeof DiffSummarySchema>;
export type PlanClaim = z.infer<typeof PlanClaimSchema>;
