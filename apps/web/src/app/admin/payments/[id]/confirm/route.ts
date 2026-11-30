import { NextResponse } from "next/server";
import { parseDecimalCents } from "@wibez/core";
import { adminApi } from "@/lib/api";
import { requireAdminViewer } from "@/lib/session";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Records whether a PayNow transfer arrived, and how much. Admins only, checked here and by the API. */
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  if (!(await requireAdminViewer())) return new NextResponse("Admins only", { status: 403 });
  const { id } = await params;
  const form = await req.formData();
  const requestId = String(form.get("request_id") ?? "");
  const back = new URL(
    form.get("from") === "request" && UUID.test(requestId) ? `/admin/requests/${requestId}` : "/admin/payments",
    req.url,
  );
  try {
    const choice = form.get("received");
    if (choice !== "true" && choice !== "false") throw new Error("Choose received or not received");
    const received = choice === "true";
    // Parsed from the typed text, so no float ever touches the amount.
    const cents = received ? parseDecimalCents(String(form.get("amount") ?? "")) : null;
    if (received && (cents === null || cents <= 0)) throw new Error("Enter the amount received, for example 88.00");
    const done = await (await adminApi()).admin.confirmPayment(id, received ? { received, amount_cents: cents! } : { received });
    back.searchParams.set("notice", done.refund_required ? "refund" : received ? "received" : "not_received");
  } catch (e) {
    back.searchParams.set("error", e instanceof Error ? e.message : "That did not work");
  }
  return NextResponse.redirect(back, { status: 303 });
}
