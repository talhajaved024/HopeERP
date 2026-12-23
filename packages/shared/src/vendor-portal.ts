import { z } from "zod";
import { newPasswordSchema } from "./auth";
import { PASSWORD_MAX_LENGTH, type ProjectStatus } from "./constants";
import { accessCodeSchema } from "./donor-portal";
import { beneficiaryCreateSchema } from "./projects";
import type { FamilyInReview, UploadInReview } from "./project-uploads";

/**
 * The vendor portal (migration 0067; owner's decisions, 23 Dec 2026). A vendor signs in with the Vendor
 * ID and a password, sees the projects given to them, sends photos and videos of the work (Before,
 * During, After) and adds the families who benefit. Everything they send waits for approval.
 * They never see donors, money, other vendors or staff.
 */

/** "VN-000012", "vn-12", "VN12" and "vn 12" → "VN-000012". Null when it is not a Vendor ID. */
export function canonicalVendorCode(value: string): string | null {
  const match = /^VN[\s-]?0*(\d{1,9})$/i.exec(value.trim());
  if (!match?.[1]) return null;
  return "VN-" + match[1].padStart(6, "0");
}

const vendorCodeSchema = z
  .string({ error: "Enter your Vendor ID" })
  .trim()
  .min(1, { error: "Enter your Vendor ID", abort: true })
  .transform((value, ctx) => {
    const code = canonicalVendorCode(value);
    if (!code) {
      ctx.addIssue({ code: "custom", message: "Enter your Vendor ID, for example VN-000012" });
      return z.NEVER;
    }
    return code;
  });

/** POST /vendor-portal/auth/login → 200 `{ vendor: VendorSession }`; one 401 for every refusal. */
export const vendorLoginSchema = z.object({
  vendorCode: vendorCodeSchema,
  password: z.string().min(1, "Enter your password").max(PASSWORD_MAX_LENGTH),
});
export type VendorLogin = z.infer<typeof vendorLoginSchema>;

/** POST /vendor-portal/auth/setup/check. Doesn't use the code up; every wrong code counts towards its 5 tries. */
export const vendorSetupCheckSchema = z.object({ vendorCode: vendorCodeSchema, code: accessCodeSchema });
export type VendorSetupCheck = z.infer<typeof vendorSetupCheckSchema>;
export interface VendorSetupCheckResult {
  name: string;
  expiresAt: string;
}

/** POST /vendor-portal/auth/setup: chooses the password and signs in. Also how a forgotten password is replaced. */
export const vendorSetupSchema = vendorSetupCheckSchema
  .extend({ password: newPasswordSchema, confirmPassword: z.string().max(PASSWORD_MAX_LENGTH) })
  .refine((v) => v.password === v.confirmPassword, { path: ["confirmPassword"], message: "The two passwords are not the same" });
export type VendorSetup = z.infer<typeof vendorSetupSchema>;

/** GET /vendor-portal/me */
export interface VendorSession {
  vendorId: string;
  vendorCode: string;
  name: string;
}

/** GET /vendor-portal/projects: the projects given to this vendor, newest first. */
export interface VendorProject {
  id: string;
  projectCode: string;
  title: string;
  projectType: string | null;
  deploymentArea: string | null;
  status: ProjectStatus;
  statusLabel: string;
  startDate: string | null;
  completionDate: string | null;
  /** False for a cancelled project: nothing more can be sent. */
  canSend: boolean;
  /** This vendor's own photos and videos, by what happened to them. */
  uploads: { waiting: number; approved: number; rejected: number };
}

/** GET /vendor-portal/projects/:id. Only what this vendor sent; newest first, at most 200 of each. */
export interface VendorProjectDetail extends VendorProject {
  media: UploadInReview[];
  families: FamilyInReview[];
}

/** POST /vendor-portal/projects/:id/families, with an Idempotency-Key. */
export const vendorFamilySchema = beneficiaryCreateSchema.extend({
  headOfFamily: z.string({ error: "Enter the name of the head of the family" }).trim().min(2, "Enter the name of the head of the family").max(160),
});
export type VendorFamily = z.infer<typeof vendorFamilySchema>;
export type VendorFamilyInput = z.input<typeof vendorFamilySchema>;

// ---------- Staff side (permission `vendors:manage`) --------------------------

/** GET /vendors/:id/portal-access. Labels: status kind `portal_access`. */
export interface VendorPortalAccess {
  status: "none" | "code_issued" | "active" | "inactive";
  account: { createdAt: string; lastLoginAt: string | null } | null;
  /** The live code, if one was given and not used, cancelled or expired. The code itself is never shown again. */
  code: { createdAt: string; expiresAt: string; attemptsLeft: number; createdByName: string | null } | null;
}

/** POST /vendors/:id/portal-access/code. Answered once; a new code cancels the previous one. */
export interface VendorAccessCodeIssued {
  vendorCode: string;
  name: string;
  /** Formatted for reading out: `ABCD-EFGH`. */
  code: string;
  expiresAt: string;
  /** The vendor already has a password: the code sets a new one. */
  resetsExistingAccount: boolean;
}
