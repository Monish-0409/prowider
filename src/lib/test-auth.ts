import { cookies } from "next/headers";
import { env } from "./env";
import { ApiError } from "./http";
import { createSessionToken, isSessionTokenValid } from "./signature";

const COOKIE = "prowider_test_session";
const SESSION_HOURS = 8;

export async function hasTestSession(): Promise<boolean> {
  return isSessionTokenValid((await cookies()).get(COOKIE)?.value, env.sessionSecret);
}

/** Every /api/test route calls this first. Hiding buttons in the page would not be protection. */
export async function requireTestSession(): Promise<void> {
  if (!(await hasTestSession())) throw new ApiError(401, "unauthorized", "Sign in to the test panel first.");
}

export async function startTestSession(): Promise<void> {
  const expiresAt = Date.now() + SESSION_HOURS * 3_600_000;
  (await cookies()).set(COOKIE, createSessionToken(env.sessionSecret, expiresAt), {
    httpOnly: true, sameSite: "strict", secure: process.env.NODE_ENV === "production",
    path: "/", expires: new Date(expiresAt),
  });
}

export async function endTestSession(): Promise<void> {
  (await cookies()).delete(COOKIE);
}
