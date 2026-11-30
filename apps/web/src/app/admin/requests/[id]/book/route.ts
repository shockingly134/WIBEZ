import { NextResponse } from "next/server";
import { adminApi } from "@/lib/api";
import { requireAdminViewer } from "@/lib/session";

/** Records a booking the admin has made with the venue. The API and Postgres require full payment first. */
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  if (!(await requireAdminViewer())) return new NextResponse("Admins only", { status: 403 });
  const { id } = await params;
  const form = await req.formData();
  const field = (name: string) => String(form.get(name) ?? "").trim();
  const back = new URL(`/admin/requests/${id}`, req.url);
  try {
    await (await adminApi()).admin.book(id, {
      vendor: field("vendor"),
      external_ref: field("external_ref") || undefined,
      confirmation_url: field("confirmation_url") || undefined,
    });
    back.searchParams.set("notice", "booked");
  } catch (e) {
    back.searchParams.set("error", e instanceof Error ? e.message : "Could not record the booking");
  }
  return NextResponse.redirect(back, { status: 303 });
}
