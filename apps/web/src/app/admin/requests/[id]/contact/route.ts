import { NextResponse } from "next/server";
import { CONTACT_FIELDS } from "@wibez/core";
import { adminApi } from "@/lib/api";
import { requireAdminViewer } from "@/lib/session";

/** The admin's side of venue contact details: ask for them, or record the company email after a refusal. */
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  if (!(await requireAdminViewer())) return new NextResponse("Admins only", { status: 403 });
  const { id } = await params;
  const form = await req.formData();
  const action = String(form.get("action") ?? "");
  const back = new URL(`/admin/requests/${id}`, req.url);
  try {
    const { admin } = await adminApi();
    if (action === "request") {
      const chosen = form.getAll("field").map(String);
      const reason = String(form.get("reason") ?? "").trim();
      await admin.requestContact(id, { fields: CONTACT_FIELDS.filter((f) => chosen.includes(f)), ...(reason ? { reason } : {}) });
    } else if (action === "company_email") await admin.useCompanyEmail(id);
    else throw new Error("Unknown action");
  } catch (e) {
    back.searchParams.set("error", e instanceof Error ? e.message : "That did not work");
  }
  return NextResponse.redirect(back, { status: 303 });
}
