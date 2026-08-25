import { z } from "zod";

export const BookingRequestStatusSchema = z.enum([
  "draft", "submitted", "quoted", "confirmed", "declined", "cancelled",
]);

export const BookingRequestSchema = z.object({
  id:             z.string().uuid(),
  group_id:       z.string().uuid(),
  created_by:     z.string().uuid(),
  payload:        z.record(z.unknown()),
  priority_score: z.number().min(0).max(1),
  status:         BookingRequestStatusSchema,
  submitted_at:   z.string().datetime({ offset: true }).nullable(),
  quoted_at:      z.string().datetime({ offset: true }).nullable(),
  confirmed_at:   z.string().datetime({ offset: true }).nullable(),
  declined_at:    z.string().datetime({ offset: true }).nullable(),
  cancelled_at:   z.string().datetime({ offset: true }).nullable(),
  created_at:     z.string().datetime({ offset: true }),
  updated_at:     z.string().datetime({ offset: true }),
});

export type BookingRequest       = z.infer<typeof BookingRequestSchema>;
export type BookingRequestStatus = z.infer<typeof BookingRequestStatusSchema>;
