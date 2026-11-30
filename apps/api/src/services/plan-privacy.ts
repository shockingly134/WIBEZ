import type { Actor } from "../middleware/auth";

/** Project plan rows at the HTTP boundary, including nested mutation results. */
export function plansForViewer<T>(value: T, actor: Actor): T {
  if (Array.isArray(value)) return value.map(item => plansForViewer(item, actor)) as T;
  if (!value || typeof value !== "object" || Object.getPrototypeOf(value) !== Object.prototype) return value;
  const row = value as Record<string, unknown>;
  const plan = "preferred_windows" in row && "created_by" in row && "group_id" in row;
  const mayRead = actor.role === "admin" || (row.organiser_id ?? row.created_by) === actor.id;
  return Object.fromEntries(Object.entries(row).map(([key, item]) => [
    key, plan && key === "notes" && !mayRead ? null : plansForViewer(item, actor),
  ])) as T;
}
