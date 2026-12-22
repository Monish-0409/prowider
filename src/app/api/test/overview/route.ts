import { respond } from "@/lib/http";
import { requireTestSession } from "@/lib/test-auth";
import { getOverview } from "@/lib/test-tools";

export function GET() {
  return respond(async () => {
    await requireTestSession();
    return Response.json(await getOverview());
  });
}
