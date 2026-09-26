import { NextResponse } from "next/server";
import { adminApi } from "@/lib/api";

export async function POST(
  req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  const form = await req.formData();
  const status = String(form.get("status") ?? "resolved") as
    "investigating" | "resolved" | "dismissed";

  const back = new URL("/admin/reports", req.url);
  try {
    await (await adminApi()).admin.resolveReport(id, status);
  } catch (e) {
    back.searchParams.set("error", e instanceof Error ? e.message : "Could not update report");
  }
  return NextResponse.redirect(back, { status: 303 });
}
