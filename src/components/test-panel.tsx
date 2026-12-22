"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState, type ReactNode } from "react";
import type { TestAction } from "@/app/api/test/actions/route";
import { callApi } from "@/lib/client-api";
import type { ActionResult, TestOverview } from "@/lib/types";
import { TestOverviewTables } from "./test-overview-tables";
import { Button } from "./ui";

type LoggedResult = ActionResult & { id: number; at: string };

export function TestPanel({ initial }: { initial: TestOverview }) {
  const router = useRouter();
  const [overview, setOverview] = useState(initial);
  const [log, setLog] = useState<LoggedResult[]>([]);
  const [busy, setBusy] = useState(false);
  const [serviceId, setServiceId] = useState(0);
  const [providerId, setProviderId] = useState(1);

  async function refresh() {
    const latest = await callApi<TestOverview>("/api/test/overview", "GET");
    if (latest.ok) setOverview(latest.data);
    else if (latest.status === 401) router.refresh();
  }

  // Leads can also arrive from the public form while this page is open.
  useEffect(() => {
    const timer = setInterval(() => { if (!document.hidden && !busy) void refresh(); }, 5_000);
    return () => clearInterval(timer);
  });

  async function run(action: TestAction) {
    setBusy(true);
    const result = await callApi<ActionResult>("/api/test/actions", "POST", action);
    const entry: ActionResult = result.ok ? result.data
      : { ok: false, title: "The action did not run", summary: result.error.message, lines: [] };
    setLog((current) => [
      { ...entry, id: (current[0]?.id ?? 0) + 1, at: new Date().toLocaleTimeString("en-IN") }, ...current,
    ].slice(0, 15));
    await refresh();
    setBusy(false);
  }

  async function signOut() {
    await callApi("/api/test/session", "DELETE");
    router.refresh();
  }

  const act = (label: string, action: TestAction, variant: "primary" | "secondary" | "danger" = "secondary") => (
    <Button variant={variant} disabled={busy} onClick={() => void run(action)}>{label}</Button>
  );

  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-3xl font-bold">Test panel</h1>
        <Button variant="secondary" onClick={() => void signOut()}>Sign out</Button>
      </div>

      <div className="mt-6 grid items-start gap-5 lg:grid-cols-2">
        <div className="divide-y divide-line rounded-lg bg-surface px-5">
          <Group title="Leads" note="Each test lead uses a random mobile number.">
            <Select id="test-service" label="Service" value={serviceId} onChange={setServiceId}
              options={[[0, "All three in turn"], [1, "Service 1"], [2, "Service 2"], [3, "Service 3"]]} />
            {act("Generate 1 lead", { action: "generate-leads", count: 1, serviceId }, "primary")}
            {act("Generate 10 at once", { action: "generate-leads", count: 10, serviceId })}
            {act("Generate 20 at once", { action: "generate-leads", count: 20, serviceId })}
            {act("Send 1 enquiry 10 times at once", { action: "race-duplicate", serviceId })}
          </Group>

          <Group title="Payments" note="Each button sends signed webhook calls through the real webhook handler.">
            <Select id="test-provider" label="Provider" value={providerId} onChange={setProviderId}
              options={overview.providers.map((provider) => [provider.id, provider.name])} />
            {act("Successful payment", { action: "payment", scenario: "success", providerId }, "primary")}
            {act("Failed payment", { action: "payment", scenario: "failure", providerId })}
            {act("Duplicate webhooks", { action: "payment", scenario: "duplicate", providerId })}
            {act("Invalid signature", { action: "payment", scenario: "invalid-signature", providerId })}
          </Group>

          <Group title="Recovery" note={overview.simulateEmailFailure
            ? "Email outage is on: emails for new leads will fail."
            : "Start an email outage, generate a lead, end the outage, then retry."}>
            {overview.simulateEmailFailure
              ? act("End email outage", { action: "email-failure", enabled: false }, "primary")
              : act("Start email outage", { action: "email-failure", enabled: true })}
            {act("Retry notifications", { action: "retry-notifications" })}
            {act("Retry pending allocations", { action: "retry-allocations" })}
          </Group>

          <Group title="Start again" note="Deletes all leads and payments and restores every quota.">
            <ConfirmReset disabled={busy} onConfirm={() => void run({ action: "reset" })} />
          </Group>
        </div>

        <section aria-labelledby="results" className="rounded-lg bg-surface p-5">
          <h2 id="results" className="text-lg font-bold">Results</h2>
          <div aria-live="polite" className="mt-3 max-h-[36rem] space-y-4 overflow-y-auto">
            {busy && <p className="text-muted">Running</p>}
            {log.length === 0 && !busy && <p className="text-muted">Run any test and its result will appear here.</p>}
            {log.map((entry) => <Result key={entry.id} entry={entry} />)}
          </div>
        </section>
      </div>

      <TestOverviewTables overview={overview} busy={busy}
        onSetActive={(id, active) => void run({ action: "provider-active", providerId: id, active })} />
    </>
  );
}

function Group({ title, note, children }: { title: string; note: string; children: ReactNode }) {
  return (
    <section className="py-5">
      <h2 className="text-lg font-bold">{title}</h2>
      <p className="mt-0.5 text-sm text-muted">{note}</p>
      <div className="mt-3 flex flex-wrap items-end gap-2">{children}</div>
    </section>
  );
}

function Select({ id, label, value, options, onChange }: {
  id: string; label: string; value: number; options: [number, string][]; onChange: (value: number) => void;
}) {
  return (
    <div className="mb-1 w-full">
      <label htmlFor={id} className="mb-1 block text-sm font-semibold">{label}</label>
      <select id={id} className="field max-w-60 py-2" value={value} onChange={(event) => onChange(Number(event.target.value))}>
        {options.map(([optionValue, text]) => <option key={optionValue} value={optionValue}>{text}</option>)}
      </select>
    </div>
  );
}

function ConfirmReset({ disabled, onConfirm }: { disabled: boolean; onConfirm: () => void }) {
  const [asking, setAsking] = useState(false);
  if (!asking) return <Button variant="danger" disabled={disabled} onClick={() => setAsking(true)}>Clear test data</Button>;
  return (
    <>
      <Button variant="danger" onClick={() => { setAsking(false); onConfirm(); }}>Yes, delete everything</Button>
      <Button variant="secondary" onClick={() => setAsking(false)}>Keep it</Button>
    </>
  );
}

function Result({ entry }: { entry: LoggedResult }) {
  return (
    <article className={`border-l-4 pl-4 ${entry.ok ? "border-brand" : "border-danger"}`}>
      <div className="flex flex-wrap items-baseline justify-between gap-x-3">
        <h3 className="font-semibold">{entry.title}</h3>
        <span className="text-sm text-muted">{entry.at}</span>
      </div>
      <p className={entry.ok ? "" : "text-danger"}>{entry.ok ? "" : "Needs attention: "}{entry.summary}</p>
      {entry.lines.length > 0 && (
        <ul className="mt-1.5 space-y-0.5 text-sm break-words text-muted">
          {entry.lines.map((line, i) => <li key={i}>{line}</li>)}
        </ul>
      )}
    </article>
  );
}
