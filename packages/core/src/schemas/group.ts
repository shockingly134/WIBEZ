import { z } from "zod";
import { text } from "../text";

export const GroupKindSchema = z.enum(["invite", "matched"]);

export const GroupSchema = z.object({
  id:            z.string().uuid(),
  name:          text(100),
  avatar_url:    z.string().url().nullable(),
  kind:          GroupKindSchema,
  created_by:    z.string().uuid(),
  host_enabled:  z.boolean(),
  neighbourhood: z.string().max(100).nullable(),
  created_at:    z.string().datetime({ offset: true }),
  archived_at:   z.string().datetime({ offset: true }).nullable(),
});

export type Group     = z.infer<typeof GroupSchema>;
export type GroupKind = z.infer<typeof GroupKindSchema>;
