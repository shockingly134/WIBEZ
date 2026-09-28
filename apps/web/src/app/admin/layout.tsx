import type { ReactNode } from "react";
import { redirect } from "next/navigation";
import { requireAdminViewer } from "@/lib/session";
import { signOut } from "../login/actions";

/**
 * The console shell, and its gate.
 *
 * The gate here is convenience, not security: the API checks
 * `users.role = 'admin'` on every single request behind this (CLAUDE.md rule
 * 9), so a member who guesses the URL gets 403s from the data either way. What
 * this adds is that they are sent somewhere useful instead of reading a screen
 * full of errors — and that a signed-out visitor is asked to sign in rather
 * than shown the shape of the console.
 */
export default async function AdminLayout({ children }: { children: ReactNode }) {
  const admin = await requireAdminViewer();
  if (!admin) redirect("/login");

  return (
    <div className="min-h-screen bg-neutral-950 text-neutral-100 flex">
      <nav className="w-56 shrink-0 border-r border-neutral-800 flex flex-col py-6 px-3 gap-1 text-sm">
        <p className="text-xs font-semibold text-neutral-500 uppercase tracking-widest px-3 mb-2">
          WIBEZ Admin
        </p>
        {[
          { href: "/admin",          label: "Queue",    key: "q" },
          { href: "/admin/users",    label: "People",   key: "p" },
          { href: "/admin/groups",   label: "Groups",   key: "g" },
          { href: "/admin/bookings", label: "Bookings", key: "b" },
          { href: "/admin/receipts", label: "Receipts", key: "r" },
          { href: "/admin/reports",  label: "Reports",  key: "!" },
        ].map((item) => (
          <a
            key={item.href}
            href={item.href}
            className="flex items-center justify-between px-3 py-1.5 rounded hover:bg-neutral-800 transition-colors"
          >
            <span>{item.label}</span>
            <kbd className="text-xs text-neutral-600 font-mono">{item.key}</kbd>
          </a>
        ))}

        {/* Who you are, so a shared laptop cannot quietly be somebody else. */}
        <div className="mt-auto px-3 pt-4 border-t border-neutral-800">
          <p className="text-xs text-neutral-300 truncate">{admin.display_name}</p>
          <p className="text-xs text-neutral-600 truncate mb-2">{admin.email ?? "admin"}</p>
          <form action={signOut}>
            <button
              type="submit"
              className="text-xs text-neutral-500 hover:text-neutral-300 underline underline-offset-4"
            >
              Sign out
            </button>
          </form>
        </div>
      </nav>
      <main className="flex-1 overflow-auto">{children}</main>
    </div>
  );
}
