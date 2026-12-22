import { z } from "zod";
import { env } from "@/lib/env";
import { ApiError, readJson, respond } from "@/lib/http";
import { safeEqual } from "@/lib/signature";
import { endTestSession, startTestSession } from "@/lib/test-auth";

const loginSchema = z.object({ password: z.string().max(200) });

export function POST(request: Request) {
  return respond(async () => {
    const { password } = loginSchema.parse(await readJson(request));
    if (!safeEqual(password, env.testToolsPassword)) {
      await new Promise((resolve) => setTimeout(resolve, 500)); // slow down guessing
      throw new ApiError(401, "wrong_password", "That password is not correct.");
    }
    await startTestSession();
    return Response.json({ ok: true });
  });
}

export function DELETE() {
  return respond(async () => {
    await endTestSession();
    return Response.json({ ok: true });
  });
}
