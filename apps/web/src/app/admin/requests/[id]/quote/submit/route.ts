import { NextResponse } from "next/server";
import { parseDecimalCents } from "@wibez/core";
import { adminApi } from "@/lib/api";
import { requireAdminViewer } from "@/lib/session";

/**
 * Turns the quote form into line items. Every figure stays an integer number of
 * cents from here to the database — CLAUDE.md rule 2.
 */
export async function POST(
  req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  if (!(await requireAdminViewer())) return new NextResponse("Admins only", { status: 403 });
  const { id } = await params;
  const form = await req.formData();

  const labels = form.getAll("label").map(String);
  const qtys = form.getAll("qty").map(String);
  const amounts = form.getAll("unit_dollars").map(String);

  const line_items = labels
    .map((label, i) => ({
      label: label.trim(),
      qty: Number(qtys[i] ?? 1),
      unit_cents: Math.round(Number(amounts[i] ?? 0) * 100),
    }))
    .filter((li) => li.label !== "" && Number.isFinite(li.unit_cents));

  const back = new URL(`/admin/requests/${id}/quote`, req.url);
  if (line_items.length === 0) {
    back.searchParams.set("error", "Add at least one line item");
    return NextResponse.redirect(back, { status: 303 });
  }

  // Parsed from the typed text, so no float ever touches the deposit.
  const typed = String(form.get("deposit_dollars") ?? "").trim();
  const deposit_per_head_cents = typed ? parseDecimalCents(typed) : 0;
  if (deposit_per_head_cents === null) {
    back.searchParams.set("error", "Enter the deposit as, for example, 5.00");
    return NextResponse.redirect(back, { status: 303 });
  }

  try {
    await (await adminApi()).admin.quote(id, {
      deposit_per_head_cents,
      quote_request_id: String(form.get("quote_request_id") ?? ""),
      headcount: Number(form.get("headcount")),
      line_items,
      chosen_window: {
        start: new Date(String(form.get("start"))).toISOString(),
        end: new Date(String(form.get("end"))).toISOString(),
      },
      ttl_hours: Number(form.get("ttl_hours") ?? 48),
    });
  } catch (e) {
    back.searchParams.set("error", e instanceof Error ? e.message : "Could not send the quote");
    return NextResponse.redirect(back, { status: 303 });
  }

  return NextResponse.redirect(new URL(`/admin/requests/${id}`, req.url), { status: 303 });
}
