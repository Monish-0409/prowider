import { z } from "zod";
import { readJson, respond } from "@/lib/http";
import { requireTestSession } from "@/lib/test-auth";
import * as tools from "@/lib/test-tools";
import type { ActionResult } from "@/lib/types";

export const maxDuration = 60;

const providerId = z.number().int().min(1).max(8);
const serviceId = z.number().int().min(0).max(3);

const actionSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("generate-leads"), count: z.union([z.literal(1), z.literal(10), z.literal(20)]), serviceId }),
  z.object({ action: z.literal("race-duplicate"), serviceId }),
  z.object({ action: z.literal("payment"), scenario: z.enum(["success", "failure", "duplicate", "invalid-signature"]), providerId }),
  z.object({ action: z.literal("retry-allocations") }),
  z.object({ action: z.literal("retry-notifications") }),
  z.object({ action: z.literal("email-failure"), enabled: z.boolean() }),
  z.object({ action: z.literal("provider-active"), providerId, active: z.boolean() }),
  z.object({ action: z.literal("reset") }),
]);

export type TestAction = z.input<typeof actionSchema>;

function run(input: z.output<typeof actionSchema>): Promise<ActionResult> {
  switch (input.action) {
    case "generate-leads": return tools.generateLeads(input.count, input.serviceId);
    case "race-duplicate": return tools.raceDuplicateEnquiry(input.serviceId);
    case "payment": return tools.simulatePayment(input.scenario, input.providerId);
    case "retry-allocations": return tools.retryAllocations();
    case "retry-notifications": return tools.retryNotifications();
    case "email-failure": return tools.setEmailFailure(input.enabled);
    case "provider-active": return tools.setProviderActive(input.providerId, input.active);
    case "reset": return tools.resetData();
  }
}

export function POST(request: Request) {
  return respond(async () => {
    await requireTestSession();
    return Response.json(await run(actionSchema.parse(await readJson(request))));
  });
}
