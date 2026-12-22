import type { Metadata } from "next";
import { TestLogin } from "@/components/test-login";
import { TestPanel } from "@/components/test-panel";
import { hasTestSession } from "@/lib/test-auth";
import { getOverview } from "@/lib/test-tools";
import type { TestOverview } from "@/lib/types";

export const metadata: Metadata = { title: "Test panel", robots: { index: false } };
export const dynamic = "force-dynamic";

export default async function TestToolsPage() {
  if (!(await hasTestSession())) return <TestLogin />;
  // Serialise as the API does, so dates reach the browser as strings either way.
  const overview = JSON.parse(JSON.stringify(await getOverview())) as TestOverview;
  return <TestPanel initial={overview} />;
}
