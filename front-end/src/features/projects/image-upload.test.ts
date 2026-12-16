import { describe, expect, it } from "vitest";
import { fitWithin, validateImageFile } from "@/features/projects/image-upload";

describe("fitWithin", () => {
  it("scales the longest edge down to the limit, keeping the aspect ratio", () => {
    expect(fitWithin(5120, 2880)).toEqual({ width: 2560, height: 1440 });
    expect(fitWithin(3000, 4000)).toEqual({ width: 1920, height: 2560 });
  });

  it("never enlarges", () => {
    expect(fitWithin(800, 600)).toEqual({ width: 800, height: 600 });
    expect(fitWithin(2560, 2560)).toEqual({ width: 2560, height: 2560 });
  });

  it("never produces a zero-sized edge", () => {
    expect(fitWithin(10000, 1)).toEqual({ width: 2560, height: 1 });
  });
});

describe("validateImageFile", () => {
  const file = (name: string, type: string, size = 1000) => {
    const f = new File(["x"], name, { type });
    Object.defineProperty(f, "size", { value: size });
    return f;
  };

  it("accepts JPEG, PNG and WebP", () => {
    for (const type of ["image/jpeg", "image/png", "image/webp"]) expect(validateImageFile(file("a", type))).toBeNull();
  });

  it("rejects other types and absurdly large files", () => {
    expect(validateImageFile(file("a.gif", "image/gif"))).toContain("JPEG, PNG or WebP");
    expect(validateImageFile(file("a.svg", "image/svg+xml"))).toContain("JPEG, PNG or WebP");
    expect(validateImageFile(file("big.jpg", "image/jpeg", 41 * 1024 * 1024))).toContain("too large");
  });
});
