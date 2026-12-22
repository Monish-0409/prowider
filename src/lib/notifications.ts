import { getPool } from "./db";

interface ClaimedNotification {
  id: number;
  lead_id: number;
  provider_name: string;
  provider_email: string;
}

export interface DeliveryReport {
  sent: number;
  failed: number;
}

/**
 * Stand-in for a real email provider. To send real email, replace the body of
 * this function; everything around it (outbox, claiming, retries) stays the same.
 */
async function sendLeadEmail(message: ClaimedNotification, simulateFailure: boolean): Promise<void> {
  if (simulateFailure) throw new Error("Simulated email outage: the mail server refused the connection.");
  console.info(`[email] Lead #${message.lead_id} sent to ${message.provider_email}`);
}

/**
 * Sends unsent notifications, for one lead or for all. This only ever touches
 * the notifications table, so a retry cannot create another assignment.
 *
 * FOR UPDATE SKIP LOCKED lets several workers run at once without two of them
 * taking the same row. A row stuck in "sending" for a minute (its worker died)
 * can be claimed again.
 */
export async function deliverNotifications({ leadId, limit = 300 }: { leadId?: number; limit?: number } = {}): Promise<DeliveryReport> {
  const pool = getPool();
  const { rows: claimed } = await pool.query<ClaimedNotification>(
    `WITH due AS (
       SELECT n.id FROM notifications n JOIN lead_assignments a ON a.id = n.assignment_id
        WHERE (n.status IN ('pending', 'failed')
               OR (n.status = 'sending' AND n.claimed_at < now() - interval '1 minute'))
          AND ($1::int IS NULL OR a.lead_id = $1)
        ORDER BY n.id LIMIT $2
          FOR UPDATE OF n SKIP LOCKED
     )
     UPDATE notifications n
        SET status = 'sending', claimed_at = now(), attempts = attempts + 1
       FROM due, lead_assignments a, providers p
      WHERE n.id = due.id AND a.id = n.assignment_id AND p.id = a.provider_id
      RETURNING n.id, a.lead_id, p.name AS provider_name, p.email AS provider_email`,
    [leadId ?? null, limit],
  );
  if (claimed.length === 0) return { sent: 0, failed: 0 };

  const settings = (await pool.query<{ simulate_email_failure: boolean }>(
    "SELECT simulate_email_failure FROM app_settings",
  )).rows[0];

  const report: DeliveryReport = { sent: 0, failed: 0 };
  for (const message of claimed) {
    try {
      await sendLeadEmail(message, settings?.simulate_email_failure ?? false);
      await pool.query("UPDATE notifications SET status = 'sent', sent_at = now(), last_error = NULL WHERE id = $1", [message.id]);
      report.sent++;
    } catch (error) {
      const reason = error instanceof Error ? error.message : "Unknown error";
      await pool.query("UPDATE notifications SET status = 'failed', last_error = $2 WHERE id = $1", [message.id, reason]);
      report.failed++;
    }
  }
  return report;
}
