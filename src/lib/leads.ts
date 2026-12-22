import { allocateLead, type AllocationResult } from "./allocation";
import { getPool, withTransaction } from "./db";
import { ApiError } from "./http";
import type { LeadInput } from "./lead-schema";

export interface CreatedLead {
  leadId: number;
  allocation: AllocationResult;
}

/**
 * Saves the enquiry and allocates it in one transaction. Duplicates are decided
 * by the UNIQUE (mobile, service_id) constraint, not by a prior SELECT, so two
 * identical requests arriving together cannot both succeed.
 */
export async function createLead(input: LeadInput, source: "form" | "test" = "form"): Promise<CreatedLead> {
  return withTransaction(async (tx) => {
    const inserted = (await tx.query<{ id: number }>(
      `INSERT INTO leads (customer_name, mobile, city, service_id, description, source, pending_reason)
       VALUES ($1, $2, $3, $4, $5, $6, 'Waiting for allocation.')
       ON CONFLICT ON CONSTRAINT leads_mobile_service_unique DO NOTHING
       RETURNING id`,
      [input.customerName, input.mobile, input.city, input.serviceId, input.description, source],
    )).rows[0];
    if (!inserted) {
      throw new ApiError(
        409, "duplicate_enquiry",
        `This mobile number has already sent an enquiry for Service ${input.serviceId}. You can still enquire about a different service.`,
      );
    }
    return { leadId: inserted.id, allocation: await allocateLead(tx, inserted.id) };
  });
}

/** Tries pending leads again, oldest first, each in its own transaction. */
export async function retryPendingLeads(limit = 100): Promise<CreatedLead[]> {
  const { rows } = await getPool().query<{ id: number }>(
    "SELECT id FROM leads WHERE status = 'pending' ORDER BY id LIMIT $1", [limit],
  );
  const results: CreatedLead[] = [];
  for (const { id } of rows) {
    results.push({ leadId: id, allocation: await withTransaction((tx) => allocateLead(tx, id)) });
  }
  return results;
}
