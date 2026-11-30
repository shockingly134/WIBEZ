import { z } from "zod";

export const PlanReviewSettingsSchema = z.object({
  skip_headcount_confirmation: z.boolean(),
}).strict();
export type PlanReviewSettings = z.infer<typeof PlanReviewSettingsSchema>;

export const ConfirmPlanSchema = z.object({
  window_index: z.number().int().nonnegative(),
  headcount: z.number().int().positive().max(2_147_483_647),
  note: z.string().optional(),
  venue_name: z.string().trim().min(1).max(200).optional(),
}).strict();
export type ConfirmPlanInput = z.infer<typeof ConfirmPlanSchema>;
