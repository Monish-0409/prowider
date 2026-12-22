import { env } from "./env";
import { ApiError, respond } from "./http";
import { applyPaymentEvent, logDelivery, webhookSchema } from "./payments";
import { SIGNATURE_HEADER, verifyWebhook } from "./signature";

const MAX_BODY_CHARS = 10_000;

/** POST /api/webhook/payment-success. The signature is checked on the raw body, before any parsing. */
export function handlePaymentWebhook(request: Request): Promise<Response> {
  return respond(async () => {
    const rawBody = await request.text();
    if (rawBody.length > MAX_BODY_CHARS) throw new ApiError(413, "body_too_large", "The webhook body is too large.");

    const signature = verifyWebhook(rawBody, request.headers.get(SIGNATURE_HEADER), env.webhookSecret);
    if (!signature.valid) {
      // Nothing from an unverified body is trusted, so none of it is stored.
      await logDelivery({ result: "invalid_signature", detail: signature.reason });
      throw new ApiError(401, "invalid_signature", `${signature.reason}.`);
    }

    const event = webhookSchema.parse(parseJson(rawBody));
    const { eventId, paymentId } = event;
    try {
      const outcome = await applyPaymentEvent(event);
      await logDelivery({ eventId, paymentId, result: outcome });
      // Repeats get a 200 on purpose: an error status would make a gateway keep resending.
      return Response.json({ received: true, eventId, outcome, duplicate: outcome === "duplicate" });
    } catch (error) {
      await logDelivery({ eventId, paymentId, result: "rejected", detail: error instanceof ApiError ? error.message : "Internal error" });
      throw error;
    }
  });
}

function parseJson(rawBody: string): unknown {
  try {
    return JSON.parse(rawBody);
  } catch {
    throw new ApiError(400, "invalid_json", "The request body must be valid JSON.");
  }
}
