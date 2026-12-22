import Link from "next/link";

const RULES = [
  { service: "Service 1", always: "Provider 1", rotation: "two of Providers 2, 3 and 4" },
  { service: "Service 2", always: "Provider 5", rotation: "two of Providers 6, 7 and 8" },
  { service: "Service 3", always: "Providers 1 and 4", rotation: "one of Providers 2, 3, 5, 6, 7 and 8" },
];

export default function HomePage() {
  return (
    <div className="grid gap-10 lg:grid-cols-[1.1fr_1fr] lg:gap-16">
      <section className="lg:py-10">
        <h1 className="max-w-xl text-4xl leading-tight font-bold text-balance sm:text-5xl">One enquiry reaches three providers</h1>
        <p className="mt-5 max-w-lg text-lg text-muted">
          Tell us what you need. Prowider passes your enquiry to three providers who offer that service.
        </p>
        <div className="mt-8 flex flex-wrap gap-3">
          <Link href="/request-service" className="rounded-md bg-brand px-5 py-3 font-semibold text-white hover:bg-brand-dark">Request a service</Link>
          <Link href="/dashboard" className="rounded-md border border-brand px-5 py-3 font-semibold text-brand hover:bg-wash">Open the provider dashboard</Link>
        </div>
      </section>
      <section className="self-center rounded-lg bg-surface p-6 sm:p-8">
        <h2 className="text-xl font-bold">Who receives each enquiry</h2>
        <dl className="mt-3 divide-y divide-line">
          {RULES.map((rule) => (
            <div key={rule.service} className="py-4">
              <dt className="font-semibold">{rule.service}</dt>
              <dd className="mt-1 text-muted">Always {rule.always}, then {rule.rotation} in turn.</dd>
            </div>
          ))}
        </dl>
        <p className="border-t border-line pt-4 text-muted">Each provider receives up to 10 leads a month.</p>
      </section>
    </div>
  );
}
