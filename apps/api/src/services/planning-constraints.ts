import {
  DEFAULT_PLANNING_CONSTRAINT_VALUES, profileToConstraintValues,
  type MemberPlanningConstraints, type PlanningConstraintsValues,
} from "@wibez/core";
import { sql } from "../db";

/**
 * A member's private planning limits (member_planning_constraints, 0027).
 *
 * Every function here takes the caller's own id and nothing else: there is no
 * way to ask for another member's row, and no route, admin screen or export of
 * other people may add one. The planning solver is the only other reader, and
 * it will read through its own server-side path, never a response.
 *
 * Callers check membership first (requireMember). The database checks it again
 * at write time (P0023) and deletes the row when the membership ends.
 */

const COLUMNS = sql`group_id, halal_required, budget_limit_cents, budget_comfort_cents, has_car,
  home_station, travel_comfort_min, weekday_late_ok, priority_factor, created_at, updated_at`;

type Row = Omit<MemberPlanningConstraints, "exists" | "created_at" | "updated_at"> & {
  created_at: Date | string; updated_at: Date | string;
};

const iso = (v: Date | string) => (v instanceof Date ? v.toISOString() : v);

function present(row: Row): MemberPlanningConstraints {
  return { ...row, exists: true, created_at: iso(row.created_at), updated_at: iso(row.updated_at) };
}

export async function readOwnPlanningConstraints(groupId: string, userId: string): Promise<MemberPlanningConstraints> {
  const [row] = await sql<Row[]>`
    SELECT ${COLUMNS} FROM member_planning_constraints
    WHERE group_id = ${groupId}::uuid AND user_id = ${userId}::uuid`;
  if (row) return present(row);
  // No limits set for this group: the member's own first-run profile stands in, then the defaults.
  const [profile] = await sql`SELECT home_station, travel_modes, budget_comfort_cents, budget_limit_cents, halal_required,
    priorities, weekday_late_ok FROM user_planning_profiles WHERE user_id = ${userId}::uuid`;
  const values = profile
    ? profileToConstraintValues(profile as unknown as Parameters<typeof profileToConstraintValues>[0])
    : DEFAULT_PLANNING_CONSTRAINT_VALUES;
  return { group_id: groupId, exists: false, ...values, created_at: null, updated_at: null };
}

export async function upsertOwnPlanningConstraints(
  groupId: string, userId: string, v: PlanningConstraintsValues,
): Promise<MemberPlanningConstraints> {
  const [row] = await sql<Row[]>`
    INSERT INTO member_planning_constraints (
      group_id, user_id, halal_required, budget_limit_cents, budget_comfort_cents, has_car,
      home_station, travel_comfort_min, weekday_late_ok, priority_factor)
    VALUES (${groupId}::uuid, ${userId}::uuid, ${v.halal_required}, ${v.budget_limit_cents},
      ${v.budget_comfort_cents}, ${v.has_car}, ${v.home_station}, ${v.travel_comfort_min},
      ${v.weekday_late_ok}, ${v.priority_factor})
    ON CONFLICT (group_id, user_id) DO UPDATE SET
      halal_required = EXCLUDED.halal_required,
      budget_limit_cents = EXCLUDED.budget_limit_cents,
      budget_comfort_cents = EXCLUDED.budget_comfort_cents,
      has_car = EXCLUDED.has_car,
      home_station = EXCLUDED.home_station,
      travel_comfort_min = EXCLUDED.travel_comfort_min,
      weekday_late_ok = EXCLUDED.weekday_late_ok,
      priority_factor = EXCLUDED.priority_factor,
      updated_at = now()
    RETURNING ${COLUMNS}`;
  return present(row!);
}

export async function deleteOwnPlanningConstraints(groupId: string, userId: string): Promise<boolean> {
  const rows = await sql`DELETE FROM member_planning_constraints
    WHERE group_id = ${groupId}::uuid AND user_id = ${userId}::uuid RETURNING group_id`;
  return rows.length > 0;
}
