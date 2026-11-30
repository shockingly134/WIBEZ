"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

const destinations = [
  ["/admin", "Queue"], ["/admin/users", "People"], ["/admin/groups", "Groups"],
  ["/admin/payments", "Payments"], ["/admin/refunds", "Refunds"],
  ["/admin/bookings", "Bookings"], ["/admin/receipts", "Receipts"], ["/admin/reports", "Reports"],
] as const;

export function AdminNav() {
  const pathname = usePathname();
  return <div className="wz-admin-links">
    {destinations.map(([href, label]) => {
      const active = href === "/admin" ? pathname === href || pathname.startsWith("/admin/requests/")
        : pathname === href || pathname.startsWith(`${href}/`);
      return <Link key={href} href={href} aria-current={active ? "page" : undefined}>{label}</Link>;
    })}
  </div>;
}
