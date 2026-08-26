/**
 * The Wibez meter for the API. The implementation lives in
 * `packages/db/src/wibez-store.ts` so the seed and the API score members the
 * same way; this file only binds it to the API's connection.
 */
import {
  recomputeWibez as recompute,
  recomputeWibezForGroup as recomputeGroup,
} from "@wibez/db";
import { sql } from "../db";

export const recomputeWibez = (userId: string) => recompute(sql, userId);
export const recomputeWibezForGroup = (groupId: string) => recomputeGroup(sql, groupId);
