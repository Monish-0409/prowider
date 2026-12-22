"use client";

import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { callApi } from "@/lib/client-api";
import { Button } from "./ui";

export function TestLogin() {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function signIn(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError("");
    const result = await callApi("/api/test/session", "POST", { password: new FormData(event.currentTarget).get("password") });
    setBusy(false);
    if (result.ok) router.refresh();
    else setError(result.error.message);
  }

  return (
    <form onSubmit={signIn} className="mx-auto max-w-md rounded-lg bg-surface p-6 sm:p-8">
      <h1 className="text-2xl font-bold">Test panel</h1>
      <p className="mt-2 text-muted">These tools can activate subscriptions, so they need the password supplied with the submission.</p>
      <label htmlFor="password" className="mt-6 mb-1.5 block font-semibold">Password</label>
      <input
        id="password" name="password" type="password" autoComplete="current-password" required className="field"
        aria-invalid={Boolean(error)} aria-describedby={error ? "password-error" : undefined}
      />
      {error && <p id="password-error" role="alert" className="mt-1.5 text-sm text-danger">{error}</p>}
      <Button type="submit" disabled={busy} className="mt-5 w-full py-3 text-base">Open test panel</Button>
    </form>
  );
}
