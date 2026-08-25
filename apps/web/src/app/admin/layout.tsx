import type { ReactNode } from "react";

export default function AdminLayout({ children }: { children: ReactNode }) {
  return (
    <div className="min-h-screen bg-neutral-950 text-neutral-100 flex">
      {/* Sidebar */}
      <nav className="w-56 shrink-0 border-r border-neutral-800 flex flex-col py-6 px-3 gap-1 text-sm">
        <p className="text-xs font-semibold text-neutral-500 uppercase tracking-widest px-3 mb-2">
          WIBEZ Admin
        </p>
        {[
          { href: "/admin",                label: "Queue",     key: "q" },
          { href: "/admin/bookings",       label: "Bookings",  key: "b" },
          { href: "/admin/receipts",       label: "Receipts",  key: "r" },
          { href: "/admin/reports",        label: "Reports",   key: "!" },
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
      </nav>
      {/* Content */}
      <main className="flex-1 overflow-auto">{children}</main>
    </div>
  );
}
