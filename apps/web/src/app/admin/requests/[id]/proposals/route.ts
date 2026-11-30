import { NextResponse } from "next/server";
import { parseDecimalCents, type ProposalOption } from "@wibez/core";
import { adminApi } from "@/lib/api";
import { requireAdminViewer } from "@/lib/session";

/** Propose up to three alternatives to the organiser, or withdraw a proposal. */
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  if (!(await requireAdminViewer())) return new NextResponse("Admins only", { status: 403 });
  const { id } = await params;
  const form = await req.formData();
  const field = (name: string) => String(form.get(name) ?? "").trim();
  const back = new URL(`/admin/requests/${id}`, req.url);
  try {
    const { admin } = await adminApi();
    if (field("action") === "withdraw") await admin.withdrawProposal(id, field("proposal_id"));
    else {
      const options: ProposalOption[] = [];
      for (const i of [0, 1, 2]) {
        const label = field(`label_${i}`);
        if (!label) continue;
        const extra_cents = field(`extra_${i}`) ? parseDecimalCents(field(`extra_${i}`)) : 0;
        if (extra_cents === null) throw new Error("Enter the extra cost as, for example, 10.00");
        const start = field(`start_${i}`), end = field(`end_${i}`);
        if (!start !== !end) throw new Error("Give both a start and an end, or neither");
        // The form's times are Singapore times.
        const at = (value: string) => new Date(`${value}:00+08:00`).toISOString();
        options.push({ label, extra_cents, ...(start ? { chosen_window: { start: at(start), end: at(end) } } : {}) });
      }
      const kind = field("kind") === "venue_fell_through" ? "venue_fell_through" : "change";
      await admin.createProposal(id, { kind, message: field("message"), options });
    }
    back.searchParams.set("notice", field("action") === "withdraw" ? "proposal_withdrawn" : "proposed");
  } catch (e) {
    back.searchParams.set("error", e instanceof Error ? e.message : "That did not work");
  }
  return NextResponse.redirect(back, { status: 303 });
}
