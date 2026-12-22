import type { Metadata } from "next";
import { DashboardView } from "@/components/dashboard-view";
import { getDashboard } from "@/lib/dashboard";

export const metadata: Metadata = { title: "Provider dashboard" };
export const dynamic = "force-dynamic";

export default async function DashboardPage() {
  return <DashboardView initial={await getDashboard({ q: "", service: 0, pages: "" })} />;
}
