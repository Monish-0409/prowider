import { readJson, respond } from "@/lib/http";
import { requestSubscription, subscribeSchema } from "@/lib/payments";

/** Creates a pending payment. It never activates anything. */
export function POST(request: Request) {
  return respond(async () => {
    const { providerId } = subscribeSchema.parse(await readJson(request));
    const { payment, created } = await requestSubscription(providerId);
    return Response.json({
      paymentId: payment.id, providerId: payment.provider_id, status: payment.status,
      amountPaise: payment.amount_paise, currency: payment.currency,
    }, { status: created ? 201 : 200 });
  });
}
