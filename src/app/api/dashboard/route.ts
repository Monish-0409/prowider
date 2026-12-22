import { createHash } from "node:crypto";
import { dashboardQuerySchema, getDashboard } from "@/lib/dashboard";
import { respond } from "@/lib/http";

/** Polled by /dashboard. The ETag means an unchanged dashboard costs an empty 304. */
export function GET(request: Request) {
  return respond(async () => {
    const params = Object.fromEntries(new URL(request.url).searchParams);
    const body = JSON.stringify(await getDashboard(dashboardQuerySchema.parse(params)));
    const etag = `"${createHash("sha1").update(body).digest("base64url")}"`;
    const headers = { etag, "cache-control": "private, no-cache", "content-type": "application/json" };

    if (request.headers.get("if-none-match")?.replace(/^W\//, "") === etag) {
      return new Response(null, { status: 304, headers });
    }
    return new Response(body, { headers });
  });
}
