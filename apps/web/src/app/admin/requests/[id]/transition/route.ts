import { NextResponse } from "next/server";
import { adminApi } from "@/lib/api";
import { requireAdminViewer } from "@/lib/session";
import type { ActivityRequest } from "@wibez/core";

/**
 * Backs the console's action buttons. Postgres decides whether the move is
 * legal; this only forwards it and sends the admin back to the request.
 */
export async function POST(
  req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  if (!(await requireAdminViewer())) return new NextResponse("Admins only", { status: 403 });
  const { id } = await params;
  const form = await req.formData();
  const to = String(form.get("to") ?? "") as ActivityRequest["status"];
  const reason = form.get("reason");

  const back = new URL(`/admin/requests/${id}`, req.url);
  try {
    await (await adminApi()).admin.transition(id, to, reason ? String(reason) : undefined);
  } catch (e) {
    back.searchParams.set("error", e instanceof Error ? e.message : "Transition failed");
  }
  return NextResponse.redirect(back, { status: 303 });
}
