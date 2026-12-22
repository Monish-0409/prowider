import { randomInt, randomUUID } from "node:crypto";
import { getPool, withTransaction } from "./db";
import { env } from "./env";
import { ApiError } from "./http";
import { createLead, retryPendingLeads } from "./leads";
import type { LeadInput } from "./lead-schema";
import { deliverNotifications } from "./notifications";
import { requestSubscription, type Payment, type WebhookEvent } from "./payments";
import { SIGNATURE_HEADER, signWebhook } from "./signature";
import type { ActionResult, IntegrityCheck, TestOverview } from "./types";
import { handlePaymentWebhook } from "./webhook-handler";

const NAMES = ["Asha Raman", "Vikram Shah", "Meena Iyer", "Rahul Verma", "Fatima Khan", "Arjun Nair", "Divya Menon", "Karan Gill"];
const CITIES = ["Chennai", "Bengaluru", "Hyderabad", "Mumbai", "Pune", "Kochi", "Delhi"];

function randomLead(serviceId: number): LeadInput {
  return {
    customerName: NAMES[randomInt(NAMES.length)]!,
    mobile: `${randomInt(6, 10)}${String(randomInt(1_000_000_000)).padStart(9, "0")}`,
    city: CITIES[randomInt(CITIES.length)]!,
    serviceId,
    description: `Test enquiry for Service ${serviceId}`,
  };
}

const plural = (count: number, word: string) => `${count} ${word}${count === 1 ? "" : "s"}`;

/** Runs all submissions at once through the same function the public form uses. */
async function submitTogether(inputs: LeadInput[]) {
  const startedAt = Date.now();
  const settled = await Promise.allSettled(inputs.map((input) => createLead(input, "test")));
  const elapsedMs = Date.now() - startedAt;

  const created = settled.filter((r) => r.status === "fulfilled").map((r) => r.value).sort((a, b) => a.leadId - b.leadId);
  const rejected = settled.filter((r) => r.status === "rejected").map((r) => r.reason as unknown);
  const duplicates = rejected.filter((e) => e instanceof ApiError && e.code === "duplicate_enquiry").length;
  const errors = rejected.length - duplicates;
  if (errors > 0) console.error("Test submissions failed:", rejected);
  if (created.length > 0) await deliverNotifications();

  return {
    created, duplicates, errors, elapsedMs,
    assigned: created.filter((lead) => lead.allocation.status === "assigned").length,
    pending: created.filter((lead) => lead.allocation.status === "pending").length,
    lines: created.map(({ leadId, allocation }) => allocation.status === "assigned"
      ? `Lead #${leadId}: ${allocation.providers.join(", ")}`
      : `Lead #${leadId}: pending. ${allocation.reason}`),
  };
}

/** serviceId 0 cycles through all three services. */
export async function generateLeads(count: number, serviceId: number): Promise<ActionResult> {
  const run = await submitTogether(Array.from({ length: count }, (_, i) => randomLead(serviceId || (i % 3) + 1)));
  return {
    ok: run.errors === 0,
    title: count === 1 ? "Generated a test lead" : `Generated ${count} leads simultaneously`,
    summary: `${run.assigned} assigned, ${run.pending} pending, ${plural(run.errors, "error")}, in ${run.elapsedMs} ms.`,
    lines: run.lines,
  };
}

export async function raceDuplicateEnquiry(serviceId: number): Promise<ActionResult> {
  const attempts = 10;
  const lead = randomLead(serviceId || 1);
  const run = await submitTogether(Array.from({ length: attempts }, () => lead));
  return {
    ok: run.created.length === 1 && run.duplicates === attempts - 1,
    title: `Sent the same enquiry ${attempts} times at once`,
    summary: `${run.created.length} saved, ${run.duplicates} rejected as duplicates, ${plural(run.errors, "error")}.`,
    lines: run.lines,
  };
}

/** Builds a webhook request exactly as a gateway would and passes it to the real route handler. */
async function sendWebhook(payment: Payment, type: WebhookEvent["type"], options: { eventId?: string; secret?: string } = {}) {
  const event: WebhookEvent = {
    eventId: options.eventId ?? `evt_${randomUUID()}`, type,
    paymentId: payment.id, amountPaise: payment.amount_paise, currency: payment.currency,
    ...(type === "payment.failed" ? { failureReason: "Card declined by the bank" } : {}),
  };
  const body = JSON.stringify(event);
  const response = await handlePaymentWebhook(new Request("http://gateway.test/api/webhook/payment-success", {
    method: "POST", body,
    headers: { "content-type": "application/json", [SIGNATURE_HEADER]: signWebhook(body, options.secret ?? env.webhookSecret) },
  }));
  const payload = await response.json() as { outcome?: string; error?: { message: string } };
  return { status: response.status, outcome: payload.outcome ?? payload.error?.message ?? "unknown" };
}

async function providerState(providerId: number) {
  const { rows } = await getPool().query<{ name: string; remaining: number; quota: number; resets: number; active: boolean }>(
    `SELECT p.name, q.remaining, q.quota,
            (SELECT count(*)::int FROM quota_cycles WHERE provider_id = p.id AND payment_id IS NOT NULL) AS resets,
            EXISTS (SELECT 1 FROM subscriptions WHERE provider_id = p.id AND status = 'active' AND expires_at > now()) AS active
       FROM providers p JOIN provider_quota q ON q.provider_id = p.id WHERE p.id = $1`, [providerId],
  );
  if (!rows[0]) throw new ApiError(404, "provider_not_found", "That provider does not exist.");
  return rows[0];
}

export type PaymentScenario = "success" | "failure" | "duplicate" | "invalid-signature";

export async function simulatePayment(scenario: PaymentScenario, providerId: number): Promise<ActionResult> {
  const before = await providerState(providerId);
  const { payment, created } = await requestSubscription(providerId);
  const lines = [`${created ? "Created" : "Reused"} pending payment ${payment.id}`];
  const record = (label: string, reply: { status: number; outcome: string }) => {
    lines.push(`${label}: HTTP ${reply.status}, ${reply.outcome}`);
    return reply;
  };

  let ok: boolean;
  let title: string;
  if (scenario === "success") {
    title = "Simulated a successful payment";
    ok = record("Webhook", await sendWebhook(payment, "payment.succeeded")).outcome === "activated";
  } else if (scenario === "failure") {
    title = "Simulated a failed payment";
    ok = record("Webhook", await sendWebhook(payment, "payment.failed")).outcome === "marked_failed";
  } else if (scenario === "duplicate") {
    title = "Sent the same payment event 5 times";
    const eventId = `evt_${randomUUID()}`;
    const together = await Promise.all(Array.from({ length: 4 }, () => sendWebhook(payment, "payment.succeeded", { eventId })));
    together.forEach((reply, i) => record(`Simultaneous call ${i + 1}`, reply));
    const late = record("Later repeat", await sendWebhook(payment, "payment.succeeded", { eventId }));
    ok = together.filter((reply) => reply.outcome === "activated").length === 1 && late.outcome === "duplicate";
  } else {
    title = "Sent a webhook with an invalid signature";
    ok = record("Webhook", await sendWebhook(payment, "payment.succeeded", { secret: "not-the-real-secret" })).status === 401;
  }

  const after = await providerState(providerId);
  const resets = after.resets - before.resets;
  ok &&= resets === (scenario === "success" || scenario === "duplicate" ? 1 : 0);
  lines.push(
    `Remaining quota: ${before.remaining} before, ${after.remaining} after`,
    `Subscription: ${after.active ? "active" : "not active"}`,
  );
  return { ok, title, summary: `${after.name}: quota reset ${plural(resets, "time")}.`, lines };
}

export async function retryAllocations(): Promise<ActionResult> {
  const results = await retryPendingLeads();
  const assigned = results.filter((result) => result.allocation.status === "assigned");
  if (assigned.length > 0) await deliverNotifications();
  return {
    ok: true,
    title: "Retried pending allocations",
    summary: results.length === 0 ? "There are no pending leads."
      : `${assigned.length} assigned, ${results.length - assigned.length} still pending.`,
    lines: results.map(({ leadId, allocation }) => allocation.status === "assigned"
      ? `Lead #${leadId}: ${allocation.providers.join(", ")}` : `Lead #${leadId}: still pending. ${allocation.reason}`),
  };
}

export async function retryNotifications(): Promise<ActionResult> {
  const countAssignments = async () =>
    (await getPool().query<{ n: number }>("SELECT count(*)::int AS n FROM lead_assignments")).rows[0]!.n;
  const before = await countAssignments();
  const { sent, failed } = await deliverNotifications();
  const after = await countAssignments();
  return {
    ok: failed === 0,
    title: "Retried notifications",
    summary: sent + failed === 0 ? "There are no unsent notifications." : `${sent} sent, ${failed} failed again.`,
    lines: [`Lead assignments: ${before} before, ${after} after`],
  };
}

export async function setEmailFailure(enabled: boolean): Promise<ActionResult> {
  await getPool().query("UPDATE app_settings SET simulate_email_failure = $1", [enabled]);
  return {
    ok: true, title: enabled ? "Email outage started" : "Email outage ended",
    summary: enabled ? "New leads will still be assigned, but their emails will fail." : "Emails will be delivered again. Retry the failed ones.",
    lines: [],
  };
}

export async function setProviderActive(providerId: number, active: boolean): Promise<ActionResult> {
  const { rows } = await getPool().query<{ name: string }>(
    "UPDATE providers SET is_active = $2 WHERE id = $1 RETURNING name", [providerId, active],
  );
  if (!rows[0]) throw new ApiError(404, "provider_not_found", "That provider does not exist.");
  return {
    ok: true, title: `${rows[0].name} is now ${active ? "active" : "inactive"}`,
    summary: active ? "It can receive new leads." : "It will not receive new leads.", lines: [],
  };
}

/** Clears leads and payments; services, providers and allocation rules stay. */
export async function resetData(): Promise<ActionResult> {
  await withTransaction(async (tx) => {
    await tx.query(`TRUNCATE notifications, lead_assignments, leads, quota_cycles, payment_events,
                    webhook_deliveries, payments, subscriptions RESTART IDENTITY`);
    await tx.query("UPDATE rotation_state SET last_position = 0, updated_at = now()");
    await tx.query("UPDATE providers SET is_active = true");
    await tx.query("UPDATE app_settings SET simulate_email_failure = false");
  });
  return {
    ok: true, title: "Test data cleared",
    summary: "All leads and payments were deleted and every quota is back to 10.", lines: [],
  };
}

/** Looks for broken rules directly in the database. Every count should be zero. */
export async function checkIntegrity(): Promise<IntegrityCheck[]> {
  const { rows } = await getPool().query<IntegrityCheck>(`
    SELECT 'Same mobile and service saved twice' AS name, count(*)::int AS problems FROM
      (SELECT 1 FROM leads GROUP BY mobile, service_id HAVING count(*) > 1) x
    UNION ALL SELECT 'Lead given to the same provider twice', count(*)::int FROM
      (SELECT 1 FROM lead_assignments GROUP BY lead_id, provider_id HAVING count(*) > 1) x
    UNION ALL SELECT 'Assigned lead without exactly 3 providers', count(*)::int FROM
      (SELECT 1 FROM leads l LEFT JOIN lead_assignments a ON a.lead_id = l.id
        GROUP BY l.id HAVING count(a.id) <> CASE l.status WHEN 'assigned' THEN 3 ELSE 0 END) x
    UNION ALL SELECT 'Mandatory provider missed', count(*)::int FROM leads l
      JOIN allocation_rules r ON r.service_id = l.service_id AND r.role = 'mandatory'
      WHERE l.status = 'assigned' AND NOT EXISTS
        (SELECT 1 FROM lead_assignments a WHERE a.lead_id = l.id AND a.provider_id = r.provider_id)
    UNION ALL SELECT 'Provider over quota', count(*)::int FROM quota_cycles WHERE used > quota
    UNION ALL SELECT 'Quota count differs from leads received', count(*)::int FROM quota_cycles c
      WHERE used <> (SELECT count(*) FROM lead_assignments a WHERE a.quota_cycle_id = c.id)
    UNION ALL SELECT 'Quota reset without a successful payment', count(*)::int FROM quota_cycles c
      JOIN payments p ON p.id = c.payment_id WHERE p.status <> 'succeeded'`);
  return rows;
}

export async function getOverview(): Promise<TestOverview> {
  const pool = getPool();
  const [settings, providers, rotations, pending, pendingCount, unsent, unsentCount, deliveries, integrity] = await Promise.all([
    pool.query<{ simulate_email_failure: boolean }>("SELECT simulate_email_failure FROM app_settings"),
    pool.query<TestOverview["providers"][number]>(
      `SELECT p.id, p.name, p.is_active AS "isActive", q.quota, q.used, q.remaining,
              CASE WHEN EXISTS (SELECT 1 FROM subscriptions s WHERE s.provider_id = p.id AND s.status = 'active' AND s.expires_at > now()) THEN 'Active'
                   WHEN EXISTS (SELECT 1 FROM payments y WHERE y.provider_id = p.id AND y.status = 'pending') THEN 'Payment pending'
                   ELSE 'None' END AS subscription
         FROM providers p JOIN provider_quota q ON q.provider_id = p.id ORDER BY p.id`),
    pool.query<TestOverview["rotations"][number]>(
      `SELECT s.name AS service, array_agg(p.name ORDER BY r.position) AS order,
              (array_agg(p.name ORDER BY (r.position <= t.last_position), r.position))[1] AS next
         FROM rotation_state t JOIN services s ON s.id = t.service_id
         JOIN allocation_rules r ON r.service_id = t.service_id AND r.role = 'rotation'
         JOIN providers p ON p.id = r.provider_id
        GROUP BY s.id, s.name ORDER BY s.id`),
    pool.query<TestOverview["pendingLeads"][number]>(
      `SELECT l.id, s.name AS service, l.customer_name AS "customerName", l.mobile, l.pending_reason AS reason, l.created_at AS "createdAt"
         FROM leads l JOIN services s ON s.id = l.service_id WHERE l.status = 'pending' ORDER BY l.id LIMIT 50`),
    pool.query<{ n: number }>("SELECT count(*)::int AS n FROM leads WHERE status = 'pending'"),
    pool.query<TestOverview["unsentNotifications"][number]>(
      `SELECT n.id, a.lead_id AS "leadId", p.name AS provider, n.status, n.attempts, n.last_error AS error
         FROM notifications n JOIN lead_assignments a ON a.id = n.assignment_id JOIN providers p ON p.id = a.provider_id
        WHERE n.status <> 'sent' ORDER BY n.id LIMIT 50`),
    pool.query<{ n: number }>("SELECT count(*)::int AS n FROM notifications WHERE status <> 'sent'"),
    pool.query<TestOverview["deliveries"][number]>(
      `SELECT d.id, d.event_id AS "eventId", p.name AS provider, d.result, d.detail, d.received_at AS "receivedAt"
         FROM webhook_deliveries d LEFT JOIN payments y ON y.id::text = d.payment_id LEFT JOIN providers p ON p.id = y.provider_id
        ORDER BY d.id DESC LIMIT 20`),
    checkIntegrity(),
  ]);
  return {
    simulateEmailFailure: settings.rows[0]?.simulate_email_failure ?? false,
    providers: providers.rows, rotations: rotations.rows,
    pendingLeads: pending.rows, pendingCount: pendingCount.rows[0]!.n,
    unsentNotifications: unsent.rows, unsentCount: unsentCount.rows[0]!.n,
    deliveries: deliveries.rows, integrity,
  };
}
