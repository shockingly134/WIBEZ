/**
 * Priority scoring for the API. The implementation lives in
 * `packages/db/src/priority-store.ts` so the seed script and the API rank
 * requests identically; this file only binds it to the API's connection.
 */
import {
  bookableActivityTypes as bookableFor,
  priorityInputFor as inputFor,
  recomputePriority as recompute,
  recomputeOpenRequests as recomputeOpen,
  type DatabaseSql,
} from "@wibez/db";
import { sql } from "../db";

export const bookableActivityTypes = () => bookableFor(sql);
export const priorityInputFor = (requestId: string, now?: Date) =>
  inputFor(sql, requestId, now);
export const recomputePriority = (requestId: string, now?: Date, connection: DatabaseSql = sql) =>
  recompute(connection, requestId, now);
export const recomputeOpenRequests = (now?: Date) => recomputeOpen(sql, now);
