"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { Dashboard } from "@/lib/types";

const VISIBLE_MS = 2_000;
const HIDDEN_MS = 10_000;
const HIGHLIGHT_MS = 4_000;

const leadsOf = (dashboard: Dashboard) => dashboard.providers.flatMap((provider) =>
  provider.leads.map((lead) => ({ key: `${provider.id}-${lead.leadId}`, receivedAt: lead.receivedAt })));
const newestIn = (dashboard: Dashboard) => leadsOf(dashboard).reduce((max, lead) => (lead.receivedAt > max ? lead.receivedAt : max), "");

/**
 * Keeps the dashboard current by polling. Polling (rather than a held-open
 * connection) works on serverless hosts, and unchanged data returns an empty 304.
 */
export function useLiveDashboard(initial: Dashboard, query: string) {
  const [data, setData] = useState(initial);
  const [online, setOnline] = useState(true);
  const [fresh, setFresh] = useState<ReadonlySet<string>>(new Set());
  const newestSeen = useRef(newestIn(initial));
  const pollNow = useRef<() => void>(() => undefined);

  // Drop the marks once the highlight has faded, so filtering or paging does not replay it.
  useEffect(() => {
    if (fresh.size === 0) return;
    const timer = setTimeout(() => setFresh(new Set()), HIGHLIGHT_MS);
    return () => clearTimeout(timer);
  }, [fresh]);

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    let etag: string | null = null;
    let request = new AbortController();

    async function poll() {
      clearTimeout(timer);
      request.abort(); // only the latest request may update the page
      const current = (request = new AbortController());
      try {
        const response = await fetch(`/api/dashboard?${query}`, {
          cache: "no-store", signal: current.signal, headers: etag ? { "if-none-match": etag } : {},
        });
        if (response.status !== 304) {
          if (!response.ok) throw new Error(`HTTP ${response.status}`);
          const next = (await response.json()) as Dashboard;
          if (current.signal.aborted) return;
          etag = response.headers.get("etag");
          const arrived = leadsOf(next).filter((lead) => lead.receivedAt > newestSeen.current);
          if (arrived.length > 0) {
            setFresh(new Set(arrived.map((lead) => lead.key)));
            newestSeen.current = newestIn(next);
          }
          setData(next);
        }
        setOnline(true);
      } catch {
        if (current.signal.aborted) return;
        setOnline(false);
      }
      timer = setTimeout(poll, document.hidden ? HIDDEN_MS : VISIBLE_MS);
    }

    const onVisible = () => { if (!document.hidden) void poll(); };
    pollNow.current = () => void poll();
    void poll();
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      clearTimeout(timer);
      request.abort();
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [query]);

  const refresh = useCallback(() => pollNow.current(), []);
  return { data, online, fresh, refresh };
}
