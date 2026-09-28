import { z } from "zod";

export const MemberRoleSchema = z.enum(["owner", "admin", "member"]);

export const GroupMemberSchema = z.object({
  group_id:    z.string().uuid(),
  user_id:     z.string().uuid(),
  role:        MemberRoleSchema,
  notifications_muted: z.boolean(),
  joined_at:   z.string().datetime({ offset: true }),
  left_at:     z.string().datetime({ offset: true }).nullable(),
});

export type GroupMember = z.infer<typeof GroupMemberSchema>;
export type MemberRole  = z.infer<typeof MemberRoleSchema>;
