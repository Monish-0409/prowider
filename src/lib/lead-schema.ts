import { z } from "zod";

/** Shared by the browser form and the API, so both apply the same rules. */
export const leadSchema = z.object({
  customerName: z.string({ error: "Enter your name." }).trim()
    .min(2, "Enter your name.").max(100, "Use 100 characters or fewer."),
  mobile: z.string({ error: "Enter your mobile number." })
    // Store one canonical form, so "+91 99999 99999" and "9999999999" count as the same number.
    .transform((value) => value.replace(/[\s()-]/g, "").replace(/^(\+?91|0)(?=\d{10}$)/, ""))
    .pipe(z.string().regex(/^[6-9]\d{9}$/, "Enter a valid 10-digit Indian mobile number.")),
  city: z.string({ error: "Enter your city." }).trim()
    .min(2, "Enter your city.").max(80, "Use 80 characters or fewer."),
  serviceId: z.coerce.number({ error: "Choose a service." }).int().min(1, "Choose a service.").max(3, "Choose a service."),
  description: z.string({ error: "Describe what you need." }).trim()
    .min(5, "Describe what you need in a few words.").max(1000, "Use 1,000 characters or fewer."),
});

export type LeadInput = z.output<typeof leadSchema>;
