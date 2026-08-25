import { z } from "zod";

export const SlotStatusSchema = z.enum([
  "draft",
  "open",
  "confirmed",
  "completed",
  "cancelled",
]);

export const SlotSchema = z.object({
  id: z.string().uuid(),
  title: z.string().min(1).max(100),
  venue_name: z.string().min(1).max(200),
  venue_address: z.string().min(1).max(500),
  starts_at: z.string().datetime({ offset: true }),
  ends_at: z.string().datetime({ offset: true }),
  price_cents: z.number().int().nonnegative(),
  deposit_cents: z.number().int().nonnegative(),
  min_members: z.number().int().min(4),
  max_members: z.number().int().max(12),
  status: SlotStatusSchema,
  created_at: z.string().datetime({ offset: true }),
  updated_at: z.string().datetime({ offset: true }),
});

export type Slot = z.infer<typeof SlotSchema>;
export type SlotStatus = z.infer<typeof SlotStatusSchema>;
