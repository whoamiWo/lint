import { z } from 'zod';

export const RawEvidenceSchema = z.object({
  sourcePath: z.string().min(1),
  startLine: z.number().int(),
  endLine: z.number().int(),
  quote: z.string().min(1),
}).strict();

export const RawClaimSchema = z.object({
  subject: z.string().min(1),
  predicate: z.string().min(1),
  object: z.string().min(1),
  text: z.string().min(1),
  evidence: z.array(RawEvidenceSchema).min(1),
  confidence: z.number().min(0).max(1).optional(),
}).strict();

export const RawClaimsResponseSchema = z.object({ claims: z.array(RawClaimSchema) }).strict();
