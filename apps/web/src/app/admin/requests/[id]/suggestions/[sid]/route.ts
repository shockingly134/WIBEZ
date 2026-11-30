import { NextResponse } from "next/server";
import { adminApi } from "@/lib/api";
import { requireAdminViewer } from "@/lib/session";

/**
 * Approve or refuse a change request. For a note on its own the admin chooses
 * explicitly whether it needs a new price; the API checks everything again.
 */
export async function POST(req: Request, { params }: { params: Promise<{ id: string; sid: string }> }) {
  if (!(await requireAdminViewer())) return new NextResponse("Admins only", { status: 403 });
  const { id, sid } = await params;
  const form = await req.formData();
  const action = String(form.get("action") ?? "");
  const back = new URL(`/admin/requests/${id}`, req.url);
  try {
    const { admin } = await adminApi();
    if (action === "approve") await admin.approveSuggestion(sid);
    else if (action === "approve_keep_quote") await admin.approveSuggestion(sid, false);
    else if (action === "approve_new_price") await admin.approveSuggestion(sid, true);
    else if (action === "refuse") await admin.refuseSuggestion(sid, String(form.get("reason") ?? ""));
    else throw new Error("Unknown action");
  } catch (e) {
    back.searchParams.set("error", e instanceof Error ? e.message : "That did not work");
  }
  return NextResponse.redirect(back, { status: 303 });
}
