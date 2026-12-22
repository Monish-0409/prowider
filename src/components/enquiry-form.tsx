"use client";

import { useRef, useState, type FormEvent, type ReactNode } from "react";
import { callApi, type ApiFailure } from "@/lib/client-api";
import { leadSchema } from "@/lib/lead-schema";
import type { CreatedLead } from "@/lib/leads";
import { Button, Notice } from "./ui";

export function EnquiryForm() {
  const form = useRef<HTMLFormElement>(null);
  const [sending, setSending] = useState(false);
  const [failure, setFailure] = useState<ApiFailure | null>(null);
  const [created, setCreated] = useState<CreatedLead | null>(null);

  function showFailure(error: ApiFailure) {
    setFailure(error);
    const first = error.fields && Object.keys(error.fields)[0];
    if (first) form.current?.querySelector<HTMLElement>(`[name="${first}"]`)?.focus();
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setCreated(null);
    setFailure(null);

    const parsed = leadSchema.safeParse(Object.fromEntries(new FormData(event.currentTarget)));
    if (!parsed.success) {
      const fields: Record<string, string> = {};
      for (const issue of parsed.error.issues) fields[String(issue.path[0])] ??= issue.message;
      showFailure({ message: "Check the highlighted fields.", fields });
      return;
    }

    setSending(true);
    const result = await callApi<CreatedLead>("/api/leads", "POST", parsed.data);
    setSending(false);
    if (result.ok) {
      setCreated(result.data);
      form.current?.reset();
    } else {
      showFailure(result.error);
    }
  }

  const errors = failure?.fields ?? {};
  return (
    <form ref={form} onSubmit={submit} noValidate className="mt-6 space-y-5 rounded-lg bg-surface p-5 sm:p-8">
      {failure && <Notice tone="bad">{failure.message}</Notice>}
      {created && <Confirmation lead={created} />}

      <Field name="customerName" label="Your name" error={errors.customerName}>
        {(props) => <input {...props} type="text" autoComplete="name" maxLength={100} />}
      </Field>
      <div className="grid gap-5 sm:grid-cols-2">
        <Field name="mobile" label="Mobile number" hint="10 digits" error={errors.mobile}>
          {(props) => <input {...props} type="tel" inputMode="tel" autoComplete="tel" maxLength={18} />}
        </Field>
        <Field name="city" label="City" error={errors.city}>
          {(props) => <input {...props} type="text" autoComplete="address-level2" maxLength={80} />}
        </Field>
      </div>
      <Field name="serviceId" label="Service type" error={errors.serviceId}>
        {(props) => (
          <select {...props} defaultValue="">
            <option value="" disabled>Choose a service</option>
            {[1, 2, 3].map((id) => <option key={id} value={id}>Service {id}</option>)}
          </select>
        )}
      </Field>
      <Field name="description" label="What do you need?" error={errors.description}>
        {(props) => <textarea {...props} rows={4} maxLength={1000} />}
      </Field>

      <Button type="submit" disabled={sending} className="w-full py-3 text-base sm:w-auto sm:px-8">
        {sending ? "Sending enquiry" : "Send enquiry"}
      </Button>
    </form>
  );
}

function Confirmation({ lead }: { lead: CreatedLead }) {
  return lead.allocation.status === "assigned" ? (
    <Notice tone="good">
      <strong>Enquiry #{lead.leadId} sent.</strong> It went to {lead.allocation.providers.join(", ")}.
    </Notice>
  ) : (
    <Notice tone="warn">
      <strong>Enquiry #{lead.leadId} saved.</strong> The providers for this service are not available right now, so it is waiting to be assigned. You do not need to send it again.
    </Notice>
  );
}

interface FieldProps {
  name: string;
  label: string;
  hint?: string;
  error?: string;
  children: (props: { id: string; name: string; className: string; "aria-invalid": boolean; "aria-describedby"?: string }) => ReactNode;
}

function Field({ name, label, hint, error, children }: FieldProps) {
  const note = error ?? hint;
  return (
    <div>
      <label htmlFor={name} className="mb-1.5 block font-semibold">{label}</label>
      {children({ id: name, name, className: "field", "aria-invalid": Boolean(error), "aria-describedby": note ? `${name}-note` : undefined })}
      {note && <p id={`${name}-note`} className={`mt-1.5 text-sm ${error ? "text-danger" : "text-muted"}`}>{note}</p>}
    </div>
  );
}
