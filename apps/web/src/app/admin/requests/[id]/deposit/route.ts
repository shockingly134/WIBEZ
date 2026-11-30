import { NextResponse } from "next/server";
import { adminApi } from "@/lib/api";
import { requireAdminViewer } from "@/lib/session";

const OUTCOMES = ["attended", "no_show", "excused"] as const;

/** Record who attended, then settle the no-show deposit from that record. */
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  if (!(await requireAdminViewer())) return new NextResponse("Admins only", { status: 403 });
  const { id } = await params;
  const form = await req.formData();
  const action = String(form.get("action") ?? "");
  const back = new URL(`/admin/requests/${id}`, req.url);
  try {
    const { admin } = await adminApi();
    if (action === "attendance") {
      const entries = [...form.entries()].flatMap(([name, value]) => {
        const outcome = OUTCOMES.find((o) => o === value);
        return name.startsWith("outcome_") && outcome ? [{ user_id: name.slice("outcome_".length), outcome }] : [];
      });
      if (!entries.length) throw new Error("Mark at least one person");
      await admin.recordAttendance(id, entries);
    } else if (action === "settle") await admin.settleDeposit(id);
    else throw new Error("Unknown action");
    back.searchParams.set("notice", action === "settle" ? "deposit_settled" : "attendance");
  } catch (e) {
    back.searchParams.set("error", e instanceof Error ? e.message : "That did not work");
  }
  return NextResponse.redirect(back, { status: 303 });
}
