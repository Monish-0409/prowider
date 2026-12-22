import type { ReactNode } from "react";
import type { TestOverview } from "@/lib/types";
import { Button, DateTime, QuotaMeter, Tag } from "./ui";

const RESULT_LABELS: Record<string, string> = {
  activated: "Subscription activated",
  marked_failed: "Payment marked failed",
  ignored: "Ignored, payment already settled",
  duplicate: "Duplicate ignored",
  invalid_signature: "Rejected, invalid signature",
  rejected: "Rejected",
};

interface Props {
  overview: TestOverview;
  busy: boolean;
  onSetActive: (providerId: number, active: boolean) => void;
}

/** Read-only view of what is in the database right now. */
export function TestOverviewTables({ overview, busy, onSetActive }: Props) {
  return (
    <div className="mt-5 space-y-5">
      <Panel title="Data checks" note="Counted directly in the database. Every figure should be 0.">
        <ul className="grid gap-x-10 sm:grid-cols-2">
          {overview.integrity.map((check) => (
            <li key={check.name} className="flex items-center justify-between gap-4 border-b border-line py-2">
              <span>{check.name}</span>
              <Tag tone={check.problems === 0 ? "good" : "bad"}>{check.problems}</Tag>
            </li>
          ))}
        </ul>
      </Panel>

      <Panel title="Provider quotas" note={`Next in rotation: ${overview.rotations.map((r) => `${r.service}, ${r.next}`).join("; ")}.`}>
        <Table scroll={false} head={["Provider", "Used this month", "Remaining", "Subscription", "Status", ""]}>
          {overview.providers.map((provider) => (
            <tr key={provider.id}>
              <Cell>{provider.name}</Cell>
              <Cell>
                <div className="flex min-w-48 items-center gap-3">
                  <div className="flex-1"><QuotaMeter used={provider.used} quota={provider.quota} /></div>
                  <span className="whitespace-nowrap">{provider.used} of {provider.quota}</span>
                </div>
              </Cell>
              <Cell>{provider.remaining}</Cell>
              <Cell>{provider.subscription}</Cell>
              <Cell>{provider.isActive ? "Active" : <Tag tone="bad">Inactive</Tag>}</Cell>
              <Cell>
                <Button variant="secondary" disabled={busy} onClick={() => onSetActive(provider.id, !provider.isActive)}
                  aria-label={`${provider.isActive ? "Deactivate" : "Activate"} ${provider.name}`}>
                  {provider.isActive ? "Deactivate" : "Activate"}
                </Button>
              </Cell>
            </tr>
          ))}
        </Table>
      </Panel>

      <Panel title={`Pending lead allocations (${overview.pendingCount})`}>
        {overview.pendingLeads.length === 0 ? <Empty>Every lead has been assigned.</Empty> : (
          <Table head={["Lead", "Service", "Customer", "Reason", "Received"]}>
            {overview.pendingLeads.map((lead) => (
              <tr key={lead.id}>
                <Cell>#{lead.id}</Cell><Cell className="whitespace-nowrap">{lead.service}</Cell><Cell>{lead.customerName}, {lead.mobile}</Cell>
                <Cell>{lead.reason}</Cell><Cell><DateTime value={lead.createdAt} /></Cell>
              </tr>
            ))}
          </Table>
        )}
      </Panel>

      <Panel title={`Unsent notifications (${overview.unsentCount})`}>
        {overview.unsentNotifications.length === 0 ? <Empty>Every notification has been sent.</Empty> : (
          <Table head={["Lead", "Provider", "Status", "Attempts", "Last error"]}>
            {overview.unsentNotifications.map((item) => (
              <tr key={item.id}>
                <Cell>#{item.leadId}</Cell><Cell>{item.provider}</Cell><Cell className="capitalize">{item.status}</Cell>
                <Cell>{item.attempts}</Cell><Cell>{item.error ?? "None"}</Cell>
              </tr>
            ))}
          </Table>
        )}
      </Panel>

      <Panel title="Webhook history" note="The latest 20 calls, including rejected ones.">
        {overview.deliveries.length === 0 ? <Empty>No webhook has been received yet.</Empty> : (
          <Table head={["Received", "Provider", "Result", "Detail"]}>
            {overview.deliveries.map((delivery) => (
              <tr key={delivery.id}>
                <Cell><DateTime value={delivery.receivedAt} /></Cell>
                <Cell>{delivery.provider ?? "Not trusted"}</Cell>
                <Cell>{RESULT_LABELS[delivery.result] ?? delivery.result}</Cell>
                <Cell className="break-all">{delivery.detail ?? delivery.eventId}</Cell>
              </tr>
            ))}
          </Table>
        )}
      </Panel>
    </div>
  );
}

function Panel({ title, note, children }: { title: string; note?: string; children: ReactNode }) {
  return (
    <section className="rounded-lg bg-surface p-5">
      <h2 className="text-lg font-bold">{title}</h2>
      {note && <p className="mt-0.5 text-sm text-muted">{note}</p>}
      <div className="mt-3">{children}</div>
    </section>
  );
}

function Table({ head, scroll = true, children }: { head: string[]; scroll?: boolean; children: ReactNode }) {
  return (
    <div className={scroll ? "max-h-96 overflow-auto" : "overflow-x-auto"}>
      <table className="w-full min-w-[42rem] text-left text-sm">
        <thead className="sticky top-0 bg-surface">
          <tr>{head.map((label) => <th key={label} scope="col" className="border-b border-line py-2 pr-4 font-semibold">{label || <span className="sr-only">Action</span>}</th>)}</tr>
        </thead>
        <tbody className="divide-y divide-line">{children}</tbody>
      </table>
    </div>
  );
}

function Cell({ children, className = "" }: { children: ReactNode; className?: string }) {
  return <td className={`py-2.5 pr-4 align-middle ${className}`}>{children}</td>;
}

function Empty({ children }: { children: ReactNode }) {
  return <p className="text-muted">{children}</p>;
}
