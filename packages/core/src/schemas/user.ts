import { z } from "zod";
import { text } from "../text";

export const UserRoleSchema = z.enum(["member", "admin"]);

/** Public account fields. */
export const UserSchema = z.object({
  id:           z.string().uuid(),
  display_name: text(60),
  avatar_url:   z.string().url().nullable(),
  role:         UserRoleSchema,
  created_at:   z.string().datetime({ offset: true }),
  deleted_at:   z.string().datetime({ offset: true }).nullable(),
});

/** Only the user themselves ever sees these fields. */
export const PrivateUserSchema = UserSchema.extend({
  phone: z.string().max(20).nullable(),
  email: z.string().email().nullable(),
  dob:   z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable(),
});

export const PasswordSchema = z.string().min(12, "Use at least 12 characters.").max(128, "Use at most 128 characters.");

export const RegisterUserSchema = z.object({
  display_name: text(60),
  password:     PasswordSchema,
  phone:        z.string().max(20).optional(),
  email:        z.string().email().optional(),
});

export const WibezScoreSchema = z.object({
  user_id:        z.string().uuid(),
  score:          z.number().int().min(0).max(100),
  attended_count: z.number().int().nonnegative(),
  no_show_count:  z.number().int().nonnegative(),
  conduct_flags:  z.number().int().nonnegative(),
  updated_at:     z.string().datetime({ offset: true }),
});

export type User        = z.infer<typeof UserSchema>;
export type PrivateUser = z.infer<typeof PrivateUserSchema>;
export type RegisterUser = z.infer<typeof RegisterUserSchema>;
export type UserRole    = z.infer<typeof UserRoleSchema>;
export type WibezScore  = z.infer<typeof WibezScoreSchema>;
