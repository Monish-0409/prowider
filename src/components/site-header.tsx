"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

const LINKS = [
  { href: "/request-service", label: "Request a service" },
  { href: "/dashboard", label: "Provider dashboard" },
  { href: "/test-tools", label: "Test panel" },
];

export function SiteHeader() {
  const pathname = usePathname();
  return (
    <header className="bg-brand-dark text-white">
      <div className="mx-auto flex max-w-7xl flex-wrap items-center gap-x-8 gap-y-1 px-4 py-3 sm:px-6">
        <Link href="/" className="text-xl font-bold focus-visible:outline-white">Prowider</Link>
        <nav aria-label="Main" className="flex flex-wrap gap-x-5">
          {LINKS.map(({ href, label }) => (
            <Link
              key={href} href={href} aria-current={pathname === href ? "page" : undefined}
              className="border-b-2 border-transparent py-1.5 text-sm text-[#cfdaf0] hover:text-white focus-visible:outline-white aria-[current=page]:border-white aria-[current=page]:text-white"
            >
              {label}
            </Link>
          ))}
        </nav>
      </div>
    </header>
  );
}
