import { NextResponse } from "next/server";
import { adminApi } from "@/lib/api";
import { requireAdminViewer } from "@/lib/session";

/** The admin's side of the private plan conversation: send, close or reopen. */
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  if (!(await requireAdminViewer())) return new NextResponse("Admins only", { status: 403 });
  const { id } = await params;
  const form = await req.formData();
  const action = String(form.get("action") ?? "");
  const back = new URL(`/admin/requests/${id}`, req.url);
  try {
    const { admin } = await adminApi();
    if (action === "message") await admin.sendConversationMessage(id, String(form.get("body") ?? ""));
    else if (action === "close") await admin.closeConversation(id);
    else if (action === "open") await admin.openConversation(id);
    else throw new Error("Unknown action");
  } catch (e) {
    back.searchParams.set("error", e instanceof Error ? e.message : "That did not work");
  }
  return NextResponse.redirect(back, { status: 303 });
}
