import { after } from "next/server";
import { readJson, respond } from "@/lib/http";
import { leadSchema } from "@/lib/lead-schema";
import { createLead } from "@/lib/leads";
import { deliverNotifications } from "@/lib/notifications";

/** Public enquiry endpoint used by /request-service. */
export function POST(request: Request) {
  return respond(async () => {
    const lead = await createLead(leadSchema.parse(await readJson(request)));

    // The lead is already committed, so a failed email cannot lose it.
    after(() => deliverNotifications({ leadId: lead.leadId }).catch((error: Error) => {
      console.error(`Notifications for lead #${lead.leadId} will need a retry:`, error.message);
    }));
    return Response.json(lead, { status: 201 });
  });
}
