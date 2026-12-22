import { z } from "zod";
import { getPool } from "./db";
import type { Dashboard, DashboardLead, ProviderPanel } from "./types";

export const PAGE_SIZE = 5;

export const dashboardQuerySchema = z.object({
  q: z.string().trim().max(100).default(""),
  service: z.coerce.number().int().min(0).max(3).default(0),
  /** Page per provider, e.g. "1:2,5:3". Providers not listed show page 1. */
  pages: z.string().regex(/^(\d{1,2}:\d{1,5}(,\d{1,2}:\d{1,5})*)?$/, "Use the form 1:2,5:3.").default(""),
});

export type DashboardQuery = z.output<typeof dashboardQuerySchema>;

interface ProviderRow {
  id: number;
  name: string;
  is_active: boolean;
  services: string[];
  quota: number;
  used: number;
  remaining: number;
  total_received: number;
  subscription_status: "none" | "pending" | "active" | "expired";
  expires_at: Date | null;
}

interface LeadRow {
  provider_id: number;
  lead_id: number;
  customer_name: string;
  mobile: string;
  city: string;
  service_name: string;
  description: string;
  assigned_at: Date;
  role: DashboardLead["role"];
  email_status: DashboardLead["emailStatus"];
  matching: number;
  page: number;
}

const PROVIDERS_SQL = `
  SELECT p.id, p.name, p.is_active, q.quota, q.used, q.remaining,
         ARRAY(SELECT s.name FROM provider_services ps JOIN services s ON s.id = ps.service_id
                WHERE ps.provider_id = p.id ORDER BY s.id) AS services,
         (SELECT count(*)::int FROM lead_assignments a WHERE a.provider_id = p.id) AS total_received,
         CASE WHEN active.expires_at > now() THEN 'active'
              WHEN EXISTS (SELECT 1 FROM payments WHERE provider_id = p.id AND status = 'pending') THEN 'pending'
              WHEN active.expires_at IS NOT NULL THEN 'expired'
              ELSE 'none' END AS subscription_status,
         active.expires_at
    FROM providers p
    JOIN provider_quota q ON q.provider_id = p.id
    LEFT JOIN subscriptions active ON active.provider_id = p.id AND active.status = 'active'
   ORDER BY p.id`;

// One query pages every provider's list at once: number each provider's matching
// leads, then keep the slice that provider asked for (clamped to its last page).
const LEADS_SQL = `
  WITH matching AS (
    SELECT a.provider_id, a.role, a.assigned_at, a.id AS assignment_id, l.id AS lead_id,
           l.customer_name, l.mobile, l.city, l.description, s.name AS service_name,
           n.status AS email_status,
           row_number() OVER (PARTITION BY a.provider_id ORDER BY a.assigned_at DESC, a.id DESC) AS position,
           count(*) OVER (PARTITION BY a.provider_id) AS matching
      FROM lead_assignments a
      JOIN leads l ON l.id = a.lead_id
      JOIN services s ON s.id = l.service_id
      JOIN notifications n ON n.assignment_id = a.id
     WHERE ($1 = 0 OR l.service_id = $1)
       AND ($2 = '' OR concat_ws(' ', l.customer_name, l.mobile, l.city, l.description) ILIKE '%' || $2 || '%')
  ), paged AS (
    SELECT m.*, least(greatest(coalesce(r.page, 1), 1), ceil(m.matching / $5::numeric))::int AS page
      FROM matching m
      LEFT JOIN unnest($3::int[], $4::int[]) AS r(provider_id, page) ON r.provider_id = m.provider_id
  )
  SELECT provider_id, lead_id, customer_name, mobile, city, service_name, description,
         assigned_at, role, email_status, matching::int AS matching, page
    FROM paged
   WHERE position > (page - 1) * $5 AND position <= page * $5
   ORDER BY provider_id, position`;

export async function getDashboard(query: DashboardQuery): Promise<Dashboard> {
  const requested = query.pages ? query.pages.split(",").map((pair) => pair.split(":").map(Number)) : [];
  const search = query.q.replace(/[\\%_]/g, "\\$&"); // treat % and _ as ordinary characters

  const pool = getPool();
  const [providers, leads, totals] = await Promise.all([
    pool.query<ProviderRow>(PROVIDERS_SQL),
    pool.query<LeadRow>(LEADS_SQL, [
      query.service, search, requested.map((pair) => pair[0]), requested.map((pair) => pair[1]), PAGE_SIZE,
    ]),
    pool.query<Dashboard["totals"]>(
      `SELECT count(*)::int AS leads,
              (count(*) FILTER (WHERE status = 'assigned'))::int AS assigned,
              (count(*) FILTER (WHERE status = 'pending'))::int AS pending FROM leads`,
    ),
  ]);

  return {
    totals: totals.rows[0]!,
    providers: providers.rows.map((provider): ProviderPanel => {
      const rows = leads.rows.filter((lead) => lead.provider_id === provider.id);
      const matchingLeads = rows[0]?.matching ?? 0;
      return {
        id: provider.id,
        name: provider.name,
        isActive: provider.is_active,
        services: provider.services,
        quota: provider.quota,
        used: provider.used,
        remaining: provider.remaining,
        totalReceived: provider.total_received,
        subscription: { status: provider.subscription_status, expiresAt: provider.expires_at?.toISOString() ?? null },
        matchingLeads,
        page: rows[0]?.page ?? 1,
        pageCount: Math.max(1, Math.ceil(matchingLeads / PAGE_SIZE)),
        leads: rows.map((lead) => ({
          leadId: lead.lead_id,
          customerName: lead.customer_name,
          mobile: lead.mobile,
          city: lead.city,
          serviceName: lead.service_name,
          description: lead.description,
          receivedAt: lead.assigned_at.toISOString(),
          role: lead.role,
          emailStatus: lead.email_status,
        })),
      };
    }),
  };
}
