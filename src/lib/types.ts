/** Shapes returned by the API and used by the pages. */
export interface Service { id: number; name: string }

export interface DashboardLead {
  leadId: number;
  customerName: string;
  mobile: string;
  city: string;
  serviceName: string;
  description: string;
  receivedAt: string;
  role: "mandatory" | "rotation";
  emailStatus: "pending" | "sending" | "sent" | "failed";
}

export interface ProviderPanel {
  id: number;
  name: string;
  isActive: boolean;
  services: string[];
  quota: number;
  used: number;
  remaining: number;
  totalReceived: number;
  subscription: { status: "none" | "pending" | "active" | "expired"; expiresAt: string | null };
  leads: DashboardLead[];
  matchingLeads: number;
  page: number;
  pageCount: number;
}

export interface Dashboard {
  providers: ProviderPanel[];
  totals: { leads: number; assigned: number; pending: number };
}

export interface IntegrityCheck { name: string; problems: number }

export interface TestOverview {
  simulateEmailFailure: boolean;
  providers: { id: number; name: string; isActive: boolean; quota: number; used: number; remaining: number; subscription: string }[];
  rotations: { service: string; order: string[]; next: string }[];
  pendingLeads: { id: number; service: string; customerName: string; mobile: string; reason: string; createdAt: string }[];
  pendingCount: number;
  unsentNotifications: { id: number; leadId: number; provider: string; status: string; attempts: number; error: string | null }[];
  unsentCount: number;
  deliveries: { id: number; eventId: string | null; provider: string | null; result: string; detail: string | null; receivedAt: string }[];
  integrity: IntegrityCheck[];
}

/** What every /test-tools action returns, so the page can show results one way. */
export interface ActionResult {
  ok: boolean;
  title: string;
  summary: string;
  lines: string[];
}
