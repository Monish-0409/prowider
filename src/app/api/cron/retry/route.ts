import { env } from "@/lib/env";
import { ApiError, respond } from "@/lib/http";
import { retryPendingLeads } from "@/lib/leads";
import { deliverNotifications } from "@/lib/notifications";
import { safeEqual } from "@/lib/signature";

/** Background job: retries pending leads, then unsent notifications. Vercel Cron sends the bearer token. */
export function GET(request: Request) {
  return respond(async () => {
    if (!safeEqual(request.headers.get("authorization") ?? "", `Bearer ${env.cronSecret}`)) {
      throw new ApiError(401, "unauthorized", "A valid bearer token is required.");
    }
    const leads = await retryPendingLeads();
    const assigned = leads.filter((lead) => lead.allocation.status === "assigned").length;
    return Response.json({ assigned, stillPending: leads.length - assigned, notifications: await deliverNotifications() });
  });
}
