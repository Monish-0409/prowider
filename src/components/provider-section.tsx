"use client";

import { useState } from "react";
import { callApi } from "@/lib/client-api";
import type { DashboardLead, ProviderPanel } from "@/lib/types";
import { Button, DateTime, QuotaMeter, Tag } from "./ui";

interface Props {
  provider: ProviderPanel;
  fresh: ReadonlySet<string>;
  filtered: boolean;
  onPage: (page: number) => void;
  onChanged: () => void;
}

export function ProviderSection({ provider, fresh, filtered, onPage, onChanged }: Props) {
  const { page, pageCount } = provider;
  return (
    <section aria-labelledby={`provider-${provider.id}`} className="rounded-lg bg-surface">
      <div className="p-5">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <h2 id={`provider-${provider.id}`} className="text-xl font-bold">{provider.name}</h2>
          <p className="text-sm text-muted">{provider.services.join(", ")}</p>
          {!provider.isActive && <Tag tone="bad">Inactive</Tag>}
          {provider.remaining === 0 && <Tag tone="warn">Quota full</Tag>}
        </div>

        <div className="mt-4"><QuotaMeter used={provider.used} quota={provider.quota} /></div>
        <dl className="mt-3 grid grid-cols-3 gap-3">
          <Figure label="Monthly quota" value={provider.quota} />
          <Figure label="Remaining" value={provider.remaining} />
          <Figure label="Total received" value={provider.totalReceived} />
        </dl>
        <Subscription provider={provider} onChanged={onChanged} />
      </div>

      {provider.leads.length === 0 ? (
        <p className="border-t border-line px-5 py-6 text-muted">
          {filtered ? "No leads match your search." : "No leads yet. New ones will appear here."}
        </p>
      ) : (
        <ul className="divide-y divide-line border-t border-line">
          {provider.leads.map((lead) => (
            <LeadRow key={lead.leadId} lead={lead} isNew={fresh.has(`${provider.id}-${lead.leadId}`)} />
          ))}
        </ul>
      )}

      {pageCount > 1 && (
        <nav aria-label={`${provider.name} lead pages`} className="flex items-center justify-between border-t border-line px-5 py-3">
          <Button variant="secondary" disabled={page <= 1} onClick={() => onPage(page - 1)}>Newer</Button>
          <span className="text-sm text-muted">Page {page} of {pageCount}</span>
          <Button variant="secondary" disabled={page >= pageCount} onClick={() => onPage(page + 1)}>Older</Button>
        </nav>
      )}
    </section>
  );
}

function Figure({ label, value }: { label: string; value: number }) {
  return (
    <div className="flex flex-col-reverse">
      <dt className="text-sm text-muted">{label}</dt>
      <dd className="text-2xl leading-tight font-bold">{value}</dd>
    </div>
  );
}

function LeadRow({ lead, isNew }: { lead: DashboardLead; isNew: boolean }) {
  return (
    <li className={`px-5 py-3.5 ${isNew ? "just-arrived" : ""}`}>
      <div className="flex flex-wrap items-baseline justify-between gap-x-4">
        <p className="font-semibold">{lead.customerName}</p>
        <p className="text-sm text-muted"><DateTime value={lead.receivedAt} /></p>
      </div>
      <p className="mt-0.5 flex flex-wrap gap-x-4 text-sm">
        <a href={`tel:+91${lead.mobile}`} className="text-brand underline underline-offset-2">{lead.mobile}</a>
        <span>{lead.city}</span>
        <span>{lead.serviceName}</span>
        {lead.emailStatus === "failed" && <span className="font-semibold text-danger">Email not delivered</span>}
      </p>
      <p className="mt-1 text-sm break-words text-muted">{lead.description}</p>
    </li>
  );
}

function Subscription({ provider, onChanged }: { provider: ProviderPanel; onChanged: () => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const { status, expiresAt } = provider.subscription;

  async function request() {
    setBusy(true);
    setError("");
    const result = await callApi("/api/subscribe", "POST", { providerId: provider.id });
    setBusy(false);
    if (result.ok) onChanged();
    else setError(result.error.message);
  }

  return (
    <div className="mt-4 flex min-h-10 flex-wrap items-center justify-between gap-3 text-sm">
      <p className="text-muted">
        {status === "active" && expiresAt && <>Subscription active until <DateTime value={expiresAt} /></>}
        {status === "pending" && "Payment pending. Waiting for the payment gateway to confirm."}
        {status === "expired" && "Subscription expired."}
        {status === "none" && "No subscription."}
      </p>
      {(status === "none" || status === "expired") && (
        <Button variant="secondary" disabled={busy} onClick={request}>Request subscription</Button>
      )}
      {error && <p role="alert" className="text-danger">{error}</p>}
    </div>
  );
}
