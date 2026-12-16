import { describe, expect, it } from "vitest";
import type { Permission } from "@hope/shared";
import { lookupHelpers } from "@/components/shell/lookups-context";
import { can, canAll, canAny, isPermission } from "@/lib/rbac";
import { TEST_LOOKUPS } from "@/test/lookups";

// The session carries the permission list (from the database); these are sample lists.
const viewer: Permission[] = ["donors:read", "projects:read"];
const finance: Permission[] = ["donors:read", "donors:write", "payments:write", "payments:reverse"];

describe("can", () => {
  it("is true only for permissions in the list", () => {
    expect(can(viewer, "donors:read")).toBe(true);
    expect(can(viewer, "donors:write")).toBe(false);
    expect(can(viewer, "payments:reverse")).toBe(false);
  });

  it("denies when the list is missing or empty", () => {
    expect(can(null, "donors:read")).toBe(false);
    expect(can(undefined, "donors:read")).toBe(false);
    expect(can([], "donors:read")).toBe(false);
  });
});

describe("canAny / canAll", () => {
  it("canAny needs at least one match", () => {
    expect(canAny(viewer, ["donors:write", "donors:read"])).toBe(true);
    expect(canAny(viewer, ["donors:write", "payments:write"])).toBe(false);
    expect(canAny(viewer, [])).toBe(false);
  });

  it("canAll needs every permission", () => {
    expect(canAll(finance, ["payments:write", "payments:reverse"])).toBe(true);
    expect(canAll(finance, ["payments:write", "users:manage"])).toBe(false);
  });
});

describe("role helpers", () => {
  it("recognises permission strings", () => {
    expect(isPermission("donors:read")).toBe(true);
    expect(isPermission("donors:delete")).toBe(false);
  });

  it("labels roles and payment methods from the lookups, and prettifies unknown codes", () => {
    const lookups = lookupHelpers(TEST_LOOKUPS);
    expect(lookups.roleLabel("project_manager")).toBe("Project manager");
    expect(lookups.roleLabel("auditor")).toBe("Auditor");
    expect(lookups.paymentMethodLabel("bank_transfer")).toBe("Bank transfer");
    expect(lookups.paymentMethodLabel("crypto_wallet")).toBe("Crypto wallet");
    expect(lookups.status("partially_paid")).toEqual({ code: "partially_paid", label: "Partial", tone: "warning" });
    expect(lookups.statusLabel("in_progress", "project_status")).toBe("In progress");
  });
});
