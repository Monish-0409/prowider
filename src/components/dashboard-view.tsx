"use client";

import { useEffect, useState } from "react";
import type { Dashboard } from "@/lib/types";
import { ProviderSection } from "./provider-section";
import { useLiveDashboard } from "./use-live-dashboard";

export function DashboardView({ initial }: { initial: Dashboard }) {
  const [searchText, setSearchText] = useState("");
  const [search, setSearch] = useState("");
  const [service, setService] = useState(0);
  const [pages, setPages] = useState<Record<number, number>>({});

  // Wait until typing stops before searching.
  useEffect(() => {
    const timer = setTimeout(() => {
      setSearch(searchText.trim());
      setPages({});
    }, 300);
    return () => clearTimeout(timer);
  }, [searchText]);

  const query = new URLSearchParams({
    q: search, service: String(service),
    pages: Object.entries(pages).map(([id, page]) => `${id}:${page}`).join(","),
  }).toString();
  const { data, online, fresh, refresh } = useLiveDashboard(initial, query);
  const filtered = search !== "" || service !== 0;

  return (
    <>
      <div className="flex flex-wrap items-end justify-between gap-x-8 gap-y-3">
        <div>
          <h1 className="text-3xl font-bold">Provider dashboard</h1>
          <p className="mt-2 text-muted">
            {data.totals.leads} enquiries received, {data.totals.assigned} assigned, {data.totals.pending} waiting for a provider.
          </p>
        </div>
        <p role="status" className={`flex items-center gap-2 text-sm ${online ? "text-muted" : "font-semibold text-danger"}`}>
          <span aria-hidden className={`size-2.5 rounded-full ${online ? "bg-[#1a9b78]" : "bg-danger"}`} />
          {online ? "Live. New leads appear here automatically." : "Connection lost. Trying again."}
        </p>
      </div>

      <div className="mt-6 flex flex-col gap-3 sm:flex-row">
        <div className="flex-1">
          <label htmlFor="search" className="mb-1.5 block text-sm font-semibold">Search leads</label>
          <input
            id="search" type="search" className="field" placeholder="Name, mobile, city or description" maxLength={100}
            value={searchText} onChange={(event) => setSearchText(event.target.value)}
          />
        </div>
        <div className="sm:w-52">
          <label htmlFor="service" className="mb-1.5 block text-sm font-semibold">Service</label>
          <select id="service" className="field" value={service}
            onChange={(event) => { setService(Number(event.target.value)); setPages({}); }}>
            <option value={0}>All services</option>
            {[1, 2, 3].map((id) => <option key={id} value={id}>Service {id}</option>)}
          </select>
        </div>
      </div>

      <div className="mt-6 grid items-start gap-5 lg:grid-cols-2">
        {data.providers.map((provider) => (
          <ProviderSection
            key={provider.id} provider={provider} fresh={fresh} filtered={filtered} onChanged={refresh}
            onPage={(page) => setPages((current) => ({ ...current, [provider.id]: page }))}
          />
        ))}
      </div>
    </>
  );
}
