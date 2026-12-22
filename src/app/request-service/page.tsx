import type { Metadata } from "next";
import { EnquiryForm } from "@/components/enquiry-form";

export const metadata: Metadata = { title: "Request a service" };

export default function RequestServicePage() {
  return (
    <div className="mx-auto max-w-2xl">
      <h1 className="text-3xl font-bold">Request a service</h1>
      <p className="mt-2 text-muted">Fill in your details and we will pass them to three providers.</p>
      <EnquiryForm />
    </div>
  );
}
