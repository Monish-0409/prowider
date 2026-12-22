import type { PoolClient } from "pg";
import { z } from "zod";
import { getPool, withTransaction } from "./db";
import { ApiError } from "./http";

const SUBSCRIPTION_PRICE_PAISE = 99_900; // ₹999, a made-up price for the simulation
const SUBSCRIPTION_DAYS = 30;

export const subscribeSchema = z.object({
  providerId: z.number({ error: "providerId must be a number from 1 to 8." }).int().positive(),
});

export const webhookSchema = z.object({
  eventId: z.string().min(8).max(100),
  type: z.enum(["payment.succeeded", "payment.failed"]),
  paymentId: z.uuid(),
  amountPaise: z.number().int().positive(),
  currency: z.string().length(3),
  failureReason: z.string().max(200).optional(),
});

export type WebhookEvent = z.output<typeof webhookSchema>;

export interface Payment {
  id: string;
  provider_id: number;
  amount_paise: number;
  currency: string;
  status: "pending" | "succeeded" | "failed";
}

/** Creates a pending payment. Nothing is activated here; only the webhook can do that. */
export async function requestSubscription(providerId: number): Promise<{ payment: Payment; created: boolean }> {
  return withTransaction(async (tx) => {
    const provider = await tx.query("SELECT 1 FROM providers WHERE id = $1 FOR UPDATE", [providerId]);
    if (provider.rowCount === 0) throw new ApiError(404, "provider_not_found", "That provider does not exist.");

    const existing = (await tx.query<Payment>(
      "SELECT id, provider_id, amount_paise, currency, status FROM payments WHERE provider_id = $1 AND status = 'pending'",
      [providerId],
    )).rows[0];
    if (existing) return { payment: existing, created: false };

    const payment = (await tx.query<Payment>(
      `WITH subscription AS (INSERT INTO subscriptions (provider_id) VALUES ($1) RETURNING id)
       INSERT INTO payments (provider_id, subscription_id, amount_paise)
       SELECT $1, id, $2 FROM subscription
       RETURNING id, provider_id, amount_paise, currency, status`,
      [providerId, SUBSCRIPTION_PRICE_PAISE],
    )).rows[0]!;
    return { payment, created: true };
  });
}

export type WebhookOutcome = "activated" | "marked_failed" | "ignored" | "duplicate";

/**
 * Applies a verified gateway event exactly once.
 *
 * The event id is inserted first, in the same transaction as its effects. A
 * repeat hits the primary key and stops. If two copies arrive together, the
 * second waits for the first to commit and is then seen as a duplicate.
 */
export async function applyPaymentEvent(event: WebhookEvent): Promise<WebhookOutcome> {
  return withTransaction(async (tx) => {
    const payment = (await tx.query<Payment & { subscription_id: number }>(
      "SELECT id, provider_id, subscription_id, amount_paise, currency, status FROM payments WHERE id = $1 FOR UPDATE",
      [event.paymentId],
    )).rows[0];
    if (!payment) throw new ApiError(404, "payment_not_found", "No payment matches this event.");

    // A payment settles once. A later event for it is recorded but changes nothing.
    const outcome: Exclude<WebhookOutcome, "duplicate"> =
      payment.status !== "pending" ? "ignored"
        : event.type === "payment.succeeded" ? "activated" : "marked_failed";

    const recorded = await tx.query(
      `INSERT INTO payment_events (event_id, payment_id, type, outcome, payload)
       VALUES ($1, $2, $3, $4, $5) ON CONFLICT (event_id) DO NOTHING`,
      [event.eventId, payment.id, event.type, outcome, JSON.stringify(event)],
    );
    if (recorded.rowCount === 0) return "duplicate";

    if (outcome === "activated") {
      if (event.amountPaise !== payment.amount_paise || event.currency !== payment.currency) {
        throw new ApiError(422, "amount_mismatch", "The paid amount does not match the payment record.");
      }
      await activateSubscription(tx, payment);
    } else if (outcome === "marked_failed") {
      await tx.query(
        "UPDATE payments SET status = 'failed', failure_reason = $2, settled_at = now() WHERE id = $1",
        [payment.id, event.failureReason ?? "Payment failed at the gateway"],
      );
      await tx.query("UPDATE subscriptions SET status = 'failed' WHERE id = $1", [payment.subscription_id]);
    }
    return outcome;
  });
}

async function activateSubscription(tx: PoolClient, payment: Payment & { subscription_id: number }): Promise<void> {
  // The same provider lock that allocation takes, so a reset cannot interleave with a lead.
  await tx.query("SELECT 1 FROM providers WHERE id = $1 FOR UPDATE", [payment.provider_id]);
  await tx.query("UPDATE payments SET status = 'succeeded', settled_at = now() WHERE id = $1", [payment.id]);
  await tx.query("UPDATE subscriptions SET status = 'superseded' WHERE provider_id = $1 AND status = 'active'", [payment.provider_id]);
  await tx.query(
    `UPDATE subscriptions SET status = 'active', activated_at = now(), expires_at = now() + make_interval(days => $2)
      WHERE id = $1`, [payment.subscription_id, SUBSCRIPTION_DAYS],
  );
  // Resetting means opening a fresh cycle; the old one stays as history.
  await tx.query(
    `INSERT INTO quota_cycles (provider_id, month, cycle_no, quota, payment_id)
     SELECT p.id, current_quota_month(),
            1 + coalesce((SELECT max(cycle_no) FROM quota_cycles
                           WHERE provider_id = p.id AND month = current_quota_month()), 1),
            p.monthly_quota, $2
       FROM providers p WHERE p.id = $1`, [payment.provider_id, payment.id],
  );
}

/** Audit log of every webhook call. A logging problem must not fail the webhook itself. */
export async function logDelivery(entry: { eventId?: string; paymentId?: string; result: string; detail?: string }): Promise<void> {
  await getPool().query(
    "INSERT INTO webhook_deliveries (event_id, payment_id, result, detail) VALUES ($1, $2, $3, $4)",
    [entry.eventId ?? null, entry.paymentId ?? null, entry.result, entry.detail ?? null],
  ).catch((error: Error) => console.error("Could not log webhook delivery:", error.message));
}
