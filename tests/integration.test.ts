import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { getDashboard } from "@/lib/dashboard";
import { getPool } from "@/lib/db";
import { createLead, retryPendingLeads } from "@/lib/leads";
import { deliverNotifications } from "@/lib/notifications";
import { requestSubscription } from "@/lib/payments";
import { signWebhook } from "@/lib/signature";
import { checkIntegrity, resetData, setEmailFailure, setProviderActive } from "@/lib/test-tools";
import { handlePaymentWebhook } from "@/lib/webhook-handler";

const SECRET = "test-webhook-secret-123456";
let nextMobile = 9_000_000_000;
const lead = (serviceId: number, mobile = String(nextMobile++)) =>
  ({ customerName: "Test Customer", mobile, city: "Chennai", serviceId, description: "Integration test" });
const count = async (sql: string) => (await getPool().query<{ n: number }>(`SELECT count(*)::int AS n ${sql}`)).rows[0]!.n;
const usage = async () => (await getPool().query<{ used: number }>("SELECT used FROM provider_quota ORDER BY provider_id")).rows.map((r) => r.used);
const names = async (serviceId: number) => {
  const { allocation } = await createLead(lead(serviceId));
  return allocation.status === "assigned" ? allocation.providers.map((name) => Number(name.split(" ")[1])) : allocation.reason;
};
const send = (event: object, secret = SECRET) => {
  const body = JSON.stringify(event);
  return handlePaymentWebhook(new Request("http://test/", { method: "POST", body, headers: { "x-prowider-signature": signWebhook(body, secret) } }));
};
const event = (paymentId: string, eventId: string, overrides = {}) =>
  ({ eventId, type: "payment.succeeded", paymentId, amountPaise: 99900, currency: "INR", ...overrides });

beforeEach(async () => { await resetData(); });
afterAll(async () => {
  await getPool().end();
});
const expectConsistent = async () => expect((await checkIntegrity()).filter((check) => check.problems > 0)).toEqual([]);

describe("allocation rules", () => {
  it("Service 1: Provider 1 always, then 2, 3, 4 in rotation", async () => {
    expect([await names(1), await names(1), await names(1)]).toEqual([[1, 2, 3], [1, 4, 2], [1, 3, 4]]);
  });
  it("Service 2: Provider 5 always, then 6, 7, 8 in rotation", async () => {
    expect([await names(2), await names(2), await names(2)]).toEqual([[5, 6, 7], [5, 8, 6], [5, 7, 8]]);
  });
  it("Service 3: Providers 1 and 4 always, then the other six in turn", async () => {
    const thirds = [];
    for (let i = 0; i < 7; i++) thirds.push(((await names(3)) as number[])[2]);
    expect(thirds).toEqual([2, 3, 5, 6, 7, 8, 2]);
  });
  it("keeps a lead pending with a reason when a mandatory provider is inactive, then assigns it on retry", async () => {
    await setProviderActive(1, false);
    expect(await names(1)).toBe("Mandatory provider unavailable: Provider 1 is inactive.");
    expect(await usage()).toEqual([0, 0, 0, 0, 0, 0, 0, 0]);
    await setProviderActive(1, true);
    expect((await retryPendingLeads())[0]?.allocation.status).toBe("assigned");
    await expectConsistent();
  });
  it("skips an inactive rotation provider, and waits if too few remain", async () => {
    await setProviderActive(3, false);
    expect(await names(1)).toEqual([1, 2, 4]);
    await setProviderActive(4, false);
    expect(await names(1)).toMatch(/only 1 available: Provider 3 is inactive; Provider 4 is inactive/);
  });
  it("starts a fresh quota in a new month and keeps the old count", async () => {
    for (let i = 0; i < 10; i++) await names(2);
    expect(await names(2)).toMatch(/Provider 5 has used its full monthly quota/);
    await getPool().query("UPDATE quota_cycles SET month = (month - interval '1 month')::date");
    expect(await usage()).toEqual([0, 0, 0, 0, 0, 0, 0, 0]);
    expect(Array.isArray(await names(2))).toBe(true);
    expect(await count("FROM quota_cycles WHERE provider_id = 5")).toBe(2);
  });
});

describe("simultaneous requests", () => {
  it("20 Service 1 leads: exactly 10 assigned, 10 pending, rotation shared fairly", async () => {
    const results = await Promise.all(Array.from({ length: 20 }, () => createLead(lead(1))));
    expect(results.filter((r) => r.allocation.status === "assigned")).toHaveLength(10);
    const used = await usage();
    expect(used[0]).toBe(10);
    expect(used.slice(1, 4).sort()).toEqual([6, 7, 7]);
    await expectConsistent();
  });
  it("60 mixed leads across services that share providers: no deadlock, nobody over quota", async () => {
    const results = await Promise.allSettled(Array.from({ length: 60 }, (_, i) => createLead(lead((i % 3) + 1))));
    expect(results.filter((r) => r.status === "rejected")).toEqual([]);
    expect(Math.max(...(await usage()))).toBe(10);
    await expectConsistent();
  });
  it("the same enquiry 20 times at once is saved once", async () => {
    const same = lead(1);
    const results = await Promise.allSettled(Array.from({ length: 20 }, () => createLead(same)));
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect(await count("FROM lead_assignments")).toBe(3);
    await expect(createLead(lead(2, same.mobile))).resolves.toBeTruthy();
  });
  it("parallel retries never assign a lead twice", async () => {
    await setProviderActive(1, false);
    for (let i = 0; i < 5; i++) await createLead(lead(1));
    await setProviderActive(1, true);
    await Promise.all([retryPendingLeads(), retryPendingLeads(), retryPendingLeads()]);
    expect(await count("FROM lead_assignments")).toBe(15);
    await expectConsistent();
  });
});

describe("the database refuses bad data on its own", () => {
  it("rejects a partly assigned lead at commit", async () => {
    const { leadId } = await createLead(lead(1));
    await expect(getPool().query("DELETE FROM lead_assignments WHERE lead_id = $1 AND slot = 3", [leadId])).rejects.toThrow(/has 2 assignments/);
  });
  it("rejects usage above the quota", async () => {
    await createLead(lead(1));
    await expect(getPool().query("UPDATE quota_cycles SET used = 11")).rejects.toThrow(/quota_never_exceeded/);
  });
});

describe("payment webhook", () => {
  const fillQuota = async () => { for (let i = 0; i < 10; i++) await createLead(lead(1)); };

  it("only the webhook activates a subscription, and it resets the quota once", async () => {
    await fillQuota();
    const { payment } = await requestSubscription(1);
    expect((await requestSubscription(1)).payment.id).toBe(payment.id);
    expect((await usage())[0]).toBe(10);

    const replies = await Promise.all(Array.from({ length: 10 }, () => send(event(payment.id, "evt_same_event")).then((r) => r.json())));
    expect(replies.filter((r) => r.outcome === "activated")).toHaveLength(1);
    expect(replies.filter((r) => r.duplicate)).toHaveLength(9);
    expect((await usage())[0]).toBe(0);

    await createLead(lead(1));
    expect((await (await send(event(payment.id, "evt_same_event"))).json()).duplicate).toBe(true);
    expect((await (await send(event(payment.id, "evt_other_event"))).json()).outcome).toBe("ignored");
    expect((await usage())[0]).toBe(1);
    await expectConsistent();
  });
  it("rejects bad signatures, wrong amounts and unknown payments without side effects", async () => {
    const { payment } = await requestSubscription(2);
    expect((await send(event(payment.id, "evt_forged_1"), "wrong-secret")).status).toBe(401);
    expect((await send(event(payment.id, "evt_amount_1", { amountPaise: 1 }))).status).toBe(422);
    expect((await send(event("00000000-0000-4000-8000-000000000000", "evt_unknown_1"))).status).toBe(404);
    expect((await send({ hello: "world" })).status).toBe(400);
    expect(await count("FROM subscriptions WHERE status = 'active'")).toBe(0);
    expect(await count("FROM payment_events")).toBe(0);
    expect(await count("FROM webhook_deliveries WHERE result = 'invalid_signature'")).toBe(1);
  });
  it("records a failed payment, and lets the provider try again", async () => {
    await fillQuota();
    const first = (await requestSubscription(1)).payment;
    await send(event(first.id, "evt_failed_1", { type: "payment.failed" }));
    expect(await count("FROM payments WHERE status = 'failed'")).toBe(1);
    expect((await usage())[0]).toBe(10);
    const second = (await requestSubscription(1)).payment;
    expect(second.id).not.toBe(first.id);
    await send(event(second.id, "evt_paid_1"));
    expect((await usage())[0]).toBe(0);
  });
});

describe("notifications", () => {
  it("keeps the lead when email fails, and a retry adds no assignments", async () => {
    await setEmailFailure(true);
    const { leadId } = await createLead(lead(1));
    expect(await deliverNotifications({ leadId })).toEqual({ sent: 0, failed: 3 });
    expect(await count("FROM notifications WHERE status = 'failed' AND last_error IS NOT NULL")).toBe(3);

    await setEmailFailure(false);
    const reports = await Promise.all([deliverNotifications(), deliverNotifications()]);
    expect(reports[0].sent + reports[1].sent).toBe(3);
    expect(await count("FROM lead_assignments")).toBe(3);
  });
});

describe("dashboard", () => {
  it("searches, filters and pages from the database", async () => {
    for (let i = 0; i < 7; i++) await createLead(lead(1));
    await createLead({ ...lead(3), customerName: "Zoya 100%" });
    const provider = async (query = {}) => (await getDashboard({ q: "", service: 0, pages: "", ...query })).providers[0]!;

    expect(await provider()).toMatchObject({ totalReceived: 8, used: 8, remaining: 2, page: 1, pageCount: 2 });
    expect((await provider({ pages: "1:2" })).leads).toHaveLength(3);
    expect((await provider({ pages: "1:99" })).page).toBe(2);
    expect((await provider({ service: 3 })).matchingLeads).toBe(1);
    expect((await provider({ q: "100%" })).matchingLeads).toBe(1);
    expect((await provider({ q: "nobody" })).matchingLeads).toBe(0);
  });
});
