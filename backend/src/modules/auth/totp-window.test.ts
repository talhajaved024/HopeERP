import { generate, generateSecret } from "otplib";
import { describe, expect, it } from "vitest";
import { TOTP_STEP_SECONDS, TOTP_TOLERANCE_SECONDS } from "@hope/shared";
import { totpStep } from "./service";

/** How long an authenticator code keeps working after the app replaced it, and how early the next works. */
describe("two-step code time window", () => {
  const secret = generateSecret();
  const step = 60_000_000;
  const start = step * TOTP_STEP_SECONDS;
  const codeFor = (s: number) => generate({ secret, epoch: s * TOTP_STEP_SECONDS });

  it("is 15 seconds", () => {
    expect(TOTP_TOLERANCE_SECONDS).toBe(15);
  });

  it("accepts the current code for the whole time it is shown", async () => {
    const code = await codeFor(step);
    expect(await totpStep(secret, code, null, start)).toBe(step);
    expect(await totpStep(secret, code, null, start + TOTP_STEP_SECONDS - 1)).toBe(step);
  });

  it("accepts a code that just expired, but not after the tolerance", async () => {
    const expired = await codeFor(step - 1);
    expect(await totpStep(secret, expired, null, start + 2)).toBe(step - 1);
    expect(await totpStep(secret, expired, null, start + TOTP_TOLERANCE_SECONDS - 1)).toBe(step - 1);
    expect(await totpStep(secret, expired, null, start + TOTP_TOLERANCE_SECONDS)).toBeNull();
    expect(await totpStep(secret, expired, null, start + TOTP_STEP_SECONDS - 1)).toBeNull();
  });

  it("accepts the next code only within the tolerance before it appears", async () => {
    const next = await codeFor(step + 1);
    expect(await totpStep(secret, next, null, start)).toBeNull();
    expect(await totpStep(secret, next, null, start + TOTP_STEP_SECONDS - TOTP_TOLERANCE_SECONDS - 1)).toBeNull();
    expect(await totpStep(secret, next, null, start + TOTP_STEP_SECONDS - TOTP_TOLERANCE_SECONDS)).toBe(step + 1);
  });

  it("refuses a code two steps old, and a code that was already used", async () => {
    expect(await totpStep(secret, await codeFor(step - 2), null, start)).toBeNull();
    expect(await totpStep(secret, await codeFor(step), step, start + 5)).toBeNull();
  });
});
