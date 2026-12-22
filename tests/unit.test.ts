import { describe, expect, it } from "vitest";
import { leadSchema } from "@/lib/lead-schema";
import { pickFromRotation } from "@/lib/rotation";
import { createSessionToken, isSessionTokenValid, signWebhook, verifyWebhook } from "@/lib/signature";

const pool = [2, 3, 4].map((providerId, i) => ({ providerId, position: i + 1 }));
const ids = (last: number, eligible = pool) => pickFromRotation(eligible, last, 2).map((p) => p.providerId);

describe("rotation", () => {
  it("continues after the last position and wraps round", () => {
    expect(ids(0)).toEqual([2, 3]);
    expect(ids(2)).toEqual([4, 2]);
    expect(ids(1)).toEqual([3, 4]);
  });
  it("skips providers that are not eligible", () => {
    expect(ids(1, pool.filter((p) => p.providerId !== 3))).toEqual([4, 2]);
  });
});

describe("mobile numbers", () => {
  const parse = (mobile: string) => leadSchema.safeParse({ customerName: "Asha", mobile, city: "Pune", serviceId: 1, description: "Need help" });
  it.each(["9999999999", "+91 99999 99999", "919999999999", "099999-99999"])("stores %s as 9999999999", (value) => {
    expect(parse(value).data?.mobile).toBe("9999999999");
  });
  it.each(["12345", "5999999999", "99999999999", "abcdefghij", ""])("rejects %s", (value) => {
    expect(parse(value).success).toBe(false);
  });
});

describe("signatures", () => {
  const secret = "a-shared-secret-value";
  const header = signWebhook("{}", secret, 1000);
  it("accepts a genuine signature", () => expect(verifyWebhook("{}", header, secret, 1000).valid).toBe(true));
  it("rejects a changed body", () => expect(verifyWebhook("{ }", header, secret, 1000).valid).toBe(false));
  it("rejects another secret", () => expect(verifyWebhook("{}", header, "another-secret", 1000).valid).toBe(false));
  it("rejects an old timestamp", () => expect(verifyWebhook("{}", header, secret, 1301).valid).toBe(false));
  it("rejects a missing header", () => expect(verifyWebhook("{}", null, secret, 1000).valid).toBe(false));
  it("rejects forged and expired session tokens", () => {
    expect(isSessionTokenValid(createSessionToken(secret, 2000), secret, 1000)).toBe(true);
    expect(isSessionTokenValid(createSessionToken(secret, 2000), secret, 3000)).toBe(false);
    expect(isSessionTokenValid("9999.abc", secret, 1000)).toBe(false);
    expect(isSessionTokenValid(undefined, secret, 1000)).toBe(false);
  });
});
