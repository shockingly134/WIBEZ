/**
 * One-off check: real transit minutes from Google's Routes API, fed through the
 * planning engine's travel factor. Makes one Routes call (5 origins x 2
 * destinations = 10 elements).
 *
 *   GOOGLE_MAPS_API_KEY=... pnpm --filter @wibez/api exec tsx scripts/travel-score.ts
 */
import { PLANNING_PARAMS, travelFit } from "@wibez/core";
import { TRAVEL_TIMEOUT_MS, googleRoutesProvider, type Place } from "../src/services/travel-time";

const origins: Place[] = ["Tampines", "Jurong East", "Woodlands", "Punggol", "Raffles Place"]
  .map((s) => ({ address: `${s} MRT Station, Singapore` }));
const destinations: Place[] = [{ address: "Bugis MRT Station, Singapore" }, { address: "HarbourFront MRT Station, Singapore" }];

/** Next Saturday, 19:00 Singapore time (UTC+8, no DST). */
function nextSaturdayEvening(now = new Date()): Date {
  const sg = new Date(now.getTime() + 8 * 3600_000);
  const days = (6 - sg.getUTCDay() + 7) % 7 || 7;
  return new Date(Date.UTC(sg.getUTCFullYear(), sg.getUTCMonth(), sg.getUTCDate() + days, 19 - 8));
}

async function main() {
const key = process.env.GOOGLE_MAPS_API_KEY ?? "";
if (!key) { console.error("Set GOOGLE_MAPS_API_KEY (Routes API enabled) first. See .env.example."); process.exit(1); }

const departure = nextSaturdayEvening();
const matrix = await googleRoutesProvider(key).minutes(origins, destinations, { departure, timeoutMs: TRAVEL_TIMEOUT_MS });

console.log(`Departure ${departure.toISOString()} (Sat 19:00 SGT), travelFit k=${PLANNING_PARAMS.travelK}\n`);
for (const [j, d] of destinations.entries()) {
  console.log(`To ${d.address}`);
  console.log("  from".padEnd(18), "min".padStart(4), "  fit@30".padStart(8), " fit@45".padStart(8));
  for (const [i, o] of origins.entries()) {
    const min = matrix[i]![j];
    const name = o.address.replace(" MRT Station, Singapore", "");
    const fit = (comfort: number) => (min === null ? "  -" : travelFit(min, comfort).toFixed(2));
    console.log(`  ${name.padEnd(16)}${String(min ?? "none").padStart(4)}${fit(30).padStart(8)}${fit(45).padStart(8)}`);
  }
  console.log();
}
}

void main().catch((e) => { console.error(e instanceof Error ? e.message : e); process.exit(1); });
