import { NextResponse } from "next/server";
import { parseDecimalCents } from "@wibez/core";
import { adminApi } from "@/lib/api";
import { requireAdminViewer } from "@/lib/session";

/** Cancels a booked plan with the venue's fee as typed. The API computes the 10% and the refund. */
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  if (!(await requireAdminViewer())) return new NextResponse("Admins only", { status: 403 });
  const { id } = await params;
  const form = await req.formData();
  const back = new URL(`/admin/requests/${id}`, req.url);
  try {
    // Parsed from the typed text, so no float ever touches the amount. A blank fee is not zero.
    const venue_fee_cents = parseDecimalCents(String(form.get("venue_fee") ?? ""));
    if (venue_fee_cents === null) throw new Error("Enter the venue's fee, for example 30.00, or 0");
    const reason = String(form.get("reason") ?? "").trim();
    await (await adminApi()).admin.cancelBooking(id, { venue_fee_cents, ...(reason ? { reason } : {}) });
    back.searchParams.set("notice", "booking_cancelled");
  } catch (e) {
    back.searchParams.set("error", e instanceof Error ? e.message : "Could not cancel the booking");
  }
  return NextResponse.redirect(back, { status: 303 });
}
