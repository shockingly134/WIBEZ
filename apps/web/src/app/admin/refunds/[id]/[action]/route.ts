import { NextResponse } from "next/server";
import { adminApi } from "@/lib/api";
import { requireAdminViewer } from "@/lib/session";

/** Records what the admin did about one refund. Admins only, checked here and by the API. */
export async function POST(req: Request, { params }: { params: Promise<{ id: string; action: string }> }) {
  if (!(await requireAdminViewer())) return new NextResponse("Admins only", { status: 403 });
  const { id, action } = await params;
  const form = await req.formData();
  const field = (name: string) => String(form.get(name) ?? "").trim();
  const back = new URL("/admin/refunds", req.url);
  try {
    const { admin } = await adminApi();
    if (action === "send") await admin.sendRefund(id, { bank_reference: field("bank_reference") || undefined });
    else if (action === "cancel") await admin.cancelRefund(id, field("note"));
    else if (action === "restore") await admin.restoreRefund(id);
    else throw new Error("Unknown action");
    back.searchParams.set("notice", action === "send" ? "sent" : action === "cancel" ? "cancelled" : "restored");
  } catch (e) {
    back.searchParams.set("error", e instanceof Error ? e.message : "That did not work");
  }
  return NextResponse.redirect(back, { status: 303 });
}
