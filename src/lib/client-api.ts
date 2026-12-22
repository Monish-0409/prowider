export interface ApiFailure { message: string; fields?: Record<string, string> }

/** Browser-side JSON request. Always resolves, so callers handle one result shape. */
export async function callApi<T>(url: string, method: "GET" | "POST" | "DELETE", body?: unknown): Promise<
  { ok: true; data: T } | { ok: false; status: number; error: ApiFailure }
> {
  try {
    const response = await fetch(url, {
      method, cache: "no-store",
      ...(body === undefined ? {} : { body: JSON.stringify(body), headers: { "content-type": "application/json" } }),
    });
    const payload = await response.json();
    if (response.ok) return { ok: true, data: payload as T };
    return { ok: false, status: response.status, error: payload.error ?? { message: "The request failed. Try again." } };
  } catch {
    return { ok: false, status: 0, error: { message: "Could not reach the server. Check your connection and try again." } };
  }
}
