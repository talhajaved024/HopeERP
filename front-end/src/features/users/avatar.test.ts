import { describe, expect, it } from "vitest";
import { AVATAR_MAX_BYTES } from "@hope/shared";
import { validateAvatar } from "@/features/users/api";

const file = (bytes: number, type: string, name = "photo") => new File([new Uint8Array(bytes)], name, { type });

describe("validateAvatar", () => {
  it("accepts JPEG, PNG and WebP pictures smaller than 5 MB", () => {
    for (const type of ["image/jpeg", "image/png", "image/webp"]) {
      expect(validateAvatar(file(1024, type)), type).toBeNull();
    }
    expect(validateAvatar(file(AVATAR_MAX_BYTES - 1, "image/png"))).toBeNull();
  });

  it("refuses 5 MB or more, and other file types", () => {
    expect(validateAvatar(file(AVATAR_MAX_BYTES, "image/png"))).toBe("The picture must be smaller than 5 MB.");
    expect(validateAvatar(file(1024, "image/gif"))).toBe("Use a JPEG, PNG or WebP picture.");
    expect(validateAvatar(file(1024, "application/pdf"))).toBe("Use a JPEG, PNG or WebP picture.");
  });
});
