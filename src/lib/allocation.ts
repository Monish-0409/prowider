import type { PoolClient } from "pg";
import { pickFromRotation } from "./rotation";

export const PROVIDERS_PER_LEAD = 3;

export type AllocationResult =
  | { status: "assigned"; providers: string[] }
  | { status: "pending"; reason: string };

interface RuleRow {
  provider_id: number;
  name: string;
  role: "mandatory" | "rotation";
  position: number;
  is_active: boolean;
  monthly_quota: number;
}

interface CycleRow {
  id: number;
  provider_id: number;
  remaining: number;
}

/**
 * Assigns one lead to exactly three providers, or records why it cannot.
 * Must run inside a transaction.
 *
 * Locks are always taken in the same order (lead, then the service's rotation
 * row, then provider rows by id), so parallel allocations queue up instead of
 * deadlocking, and each one sees the quotas left by the one before.
 */
export async function allocateLead(tx: PoolClient, leadId: number): Promise<AllocationResult> {
  const lead = (await tx.query<{ service_id: number; status: string }>(
    "SELECT service_id, status FROM leads WHERE id = $1 FOR UPDATE", [leadId],
  )).rows[0];
  if (!lead) throw new Error(`Lead ${leadId} does not exist.`);
  if (lead.status === "assigned") return { status: "assigned", providers: await assignedProviders(tx, leadId) };

  const rotation = (await tx.query<{ last_position: number }>(
    "SELECT last_position FROM rotation_state WHERE service_id = $1 FOR UPDATE", [lead.service_id],
  )).rows[0];
  if (!rotation) return markPending(tx, leadId, "No allocation rule is set up for this service.");

  const rules = (await tx.query<RuleRow>(
    `SELECT r.provider_id, p.name, r.role, r.position, p.is_active, p.monthly_quota
       FROM allocation_rules r JOIN providers p ON p.id = r.provider_id
      WHERE r.service_id = $1
      ORDER BY p.id
        FOR UPDATE OF p`, [lead.service_id],
  )).rows;

  const cycles = await openQuotaCycles(tx, rules.map((rule) => rule.provider_id));
  const blockedBecause = (rule: RuleRow): string | null => {
    if (!rule.is_active) return `${rule.name} is inactive`;
    if ((cycles.get(rule.provider_id)?.remaining ?? 0) < 1) return `${rule.name} has used its full monthly quota`;
    return null;
  };

  const mandatory = rules.filter((rule) => rule.role === "mandatory").sort((a, b) => a.position - b.position);
  const blockedMandatory = mandatory.map(blockedBecause).filter((reason) => reason !== null);
  if (blockedMandatory.length > 0) {
    return markPending(tx, leadId, `Mandatory provider unavailable: ${blockedMandatory.join("; ")}.`);
  }

  const needed = PROVIDERS_PER_LEAD - mandatory.length;
  const rotating = rules.filter((rule) => rule.role === "rotation");
  const eligible = rotating.filter((rule) => blockedBecause(rule) === null);
  if (eligible.length < needed) {
    const blocked = rotating.map(blockedBecause).filter((reason) => reason !== null);
    return markPending(
      tx, leadId,
      `Needs ${needed} rotation provider${needed > 1 ? "s" : ""}, ${eligible.length === 0 ? "none" : `only ${eligible.length}`} available: ${blocked.join("; ")}.`,
    );
  }

  const byProvider = new Map(rules.map((rule) => [rule.provider_id, rule]));
  const picked = pickFromRotation(
    eligible.map((rule) => ({ providerId: rule.provider_id, position: rule.position })),
    rotation.last_position, needed,
  );
  const chosen = [...mandatory, ...picked.map((candidate) => byProvider.get(candidate.providerId)!)];
  const providerIds = chosen.map((rule) => rule.provider_id);
  const cycleIds = providerIds.map((id) => cycles.get(id)!.id);

  // The CHECK constraint on quota_cycles rejects this if any provider would go over quota.
  await tx.query("UPDATE quota_cycles SET used = used + 1 WHERE id = ANY($1::int[])", [cycleIds]);
  await tx.query(
    `WITH assigned AS (
       INSERT INTO lead_assignments (lead_id, provider_id, quota_cycle_id, role, slot)
       SELECT $1, a.provider_id, a.cycle_id, a.role, a.slot
         FROM unnest($2::int[], $3::int[], $4::text[]) WITH ORDINALITY AS a(provider_id, cycle_id, role, slot)
       RETURNING id
     )
     INSERT INTO notifications (assignment_id) SELECT id FROM assigned`,
    [leadId, providerIds, cycleIds, chosen.map((rule) => rule.role)],
  );
  await tx.query(
    "UPDATE rotation_state SET last_position = $2, updated_at = now() WHERE service_id = $1",
    [lead.service_id, picked.at(-1)?.position ?? rotation.last_position],
  );
  await tx.query(
    "UPDATE leads SET status = 'assigned', assigned_at = now(), pending_reason = NULL WHERE id = $1", [leadId],
  );
  return { status: "assigned", providers: chosen.map((rule) => rule.name) };
}

/** Returns each provider's current cycle, opening this month's first one if needed. */
async function openQuotaCycles(tx: PoolClient, providerIds: number[]): Promise<Map<number, CycleRow>> {
  await tx.query(
    `INSERT INTO quota_cycles (provider_id, month, quota)
     SELECT id, current_quota_month(), monthly_quota FROM providers WHERE id = ANY($1::int[])
     ON CONFLICT (provider_id, month, cycle_no) DO NOTHING`, [providerIds],
  );
  const { rows } = await tx.query<CycleRow>(
    `SELECT DISTINCT ON (provider_id) id, provider_id, quota - used AS remaining
       FROM quota_cycles
      WHERE provider_id = ANY($1::int[]) AND month = current_quota_month()
      ORDER BY provider_id, cycle_no DESC`, [providerIds],
  );
  return new Map(rows.map((row) => [row.provider_id, row]));
}

async function markPending(tx: PoolClient, leadId: number, reason: string): Promise<AllocationResult> {
  await tx.query("UPDATE leads SET pending_reason = $2 WHERE id = $1", [leadId, reason]);
  return { status: "pending", reason };
}

async function assignedProviders(tx: PoolClient, leadId: number): Promise<string[]> {
  const { rows } = await tx.query<{ name: string }>(
    `SELECT p.name FROM lead_assignments a JOIN providers p ON p.id = a.provider_id
      WHERE a.lead_id = $1 ORDER BY a.slot`, [leadId],
  );
  return rows.map((row) => row.name);
}
