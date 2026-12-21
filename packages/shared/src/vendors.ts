import { z } from "zod";
import {
  changesSomething,
  expectedRevision,
  idSchema,
  nullableText,
  optionalText,
  paginationQuerySchema,
  type Revisioned,
} from "./common";
import { IMAGE_MAX_BYTES, IMAGE_MIME_TYPES, type ProjectStatus } from "./constants";
import { PHONE_REGEX } from "./donors";

/**
 * Vendors (migration 0056): who carries out a project. The full record (phone, CNIC images, bank
 * details) is only for `vendors:manage`. Everyone else on staff gets a `VendorRef`; donors nothing.
 */
export const VENDOR_IMAGE_SLOTS = ["photo", "cnic_front", "cnic_back"] as const;
export type VendorImageSlot = (typeof VENDOR_IMAGE_SLOTS)[number];

/**
 * POST /vendors/image-uploads: a five-minute URL accepting one image of the declared type and
 * size. Its `key` is then sent as `photoKey`, `cnicFrontKey` or `cnicBackKey` when the vendor is
 * saved; the API checks and publishes the image at that moment.
 */
export const vendorImagePresignSchema = z.object({
  slot: z.enum(VENDOR_IMAGE_SLOTS),
  mimeType: z.enum(IMAGE_MIME_TYPES, "Use a JPEG, PNG or WebP image"),
  bytes: z.number().int().min(1).max(IMAGE_MAX_BYTES, "The image must be at most 10 MB"),
});
export type VendorImagePresign = z.infer<typeof vendorImagePresignSchema>;

const uploadKey = (slot: VendorImageSlot) =>
  z.string().regex(new RegExp(`^quarantine/vendors/${slot}/[0-9a-f-]{36}$`), "Upload the image again");

const name = z.string().trim().min(2, "Enter the vendor's name").max(160);
const PHONE_REQUIRED = "Enter the vendor's phone number";
const phone = z
  .string({ error: PHONE_REQUIRED })
  .trim()
  .min(1, { error: PHONE_REQUIRED, abort: true })
  .regex(PHONE_REGEX, "Enter a valid phone number");

/** POST /vendors. Name and phone are required (owner's rule); everything else can come later. */
export const vendorCreateSchema = z.object({
  name,
  phone,
  bankName: optionalText(120),
  accountTitle: optionalText(160),
  accountNumber: optionalText(60),
  photoKey: uploadKey("photo").optional(),
  cnicFrontKey: uploadKey("cnic_front").optional(),
  cnicBackKey: uploadKey("cnic_back").optional(),
});
export type VendorCreate = z.infer<typeof vendorCreateSchema>;
export type VendorCreateInput = z.input<typeof vendorCreateSchema>;

/** PATCH /vendors/:id. `null` clears a bank detail or removes an image; name and phone can only change. */
export const vendorUpdateSchema = z
  .object({
    expectedRevision,
    name: name.optional(),
    phone: phone.optional(),
    bankName: nullableText(120),
    accountTitle: nullableText(160),
    accountNumber: nullableText(60),
    photoKey: uploadKey("photo").nullable().optional(),
    cnicFrontKey: uploadKey("cnic_front").nullable().optional(),
    cnicBackKey: uploadKey("cnic_back").nullable().optional(),
    /** Switched off: no longer offered for projects. Vendors are never deleted. */
    isActive: z.boolean().optional(),
  })
  .refine(changesSomething, {
    message: "Provide at least one field to update",
  });
export type VendorUpdate = z.infer<typeof vendorUpdateSchema>;
export type VendorUpdateInput = z.input<typeof vendorUpdateSchema>;

export const vendorListQuerySchema = paginationQuerySchema.extend({
  /** Matches the name (contains) or the vendor ID (prefix). */
  search: optionalText(100),
  active: z.enum(["true", "false"]).optional(),
});
export type VendorListQuery = z.infer<typeof vendorListQuerySchema>;

/** `vendorId` of a project. */
export const vendorIdSchema = idSchema;

/** What all staff may see of a vendor: GET /vendors/options (active ones) and `Project.vendor`. */
export interface VendorRef {
  id: string;
  /** "VN-000001", given by the system. */
  vendorCode: string;
  name: string;
}

/** Signed links that stop working after five minutes: fetch the vendor again for new ones. */
export interface VendorImage {
  thumbUrl: string;
  url: string;
}

/** What is still to be added to a vendor. "bank" while any of the three bank details is missing. */
export type VendorMissing = VendorImageSlot | "bank";

/** GET /vendors */
export interface VendorListItem extends VendorRef {
  phone: string;
  isActive: boolean;
  photo: VendorImage | null;
  missing: VendorMissing[];
  projectCount: number;
  createdAt: string;
}

/** GET /vendors/:id */
export interface Vendor extends VendorListItem, Revisioned {
  bankName: string | null;
  accountTitle: string | null;
  accountNumber: string | null;
  cnicFront: VendorImage | null;
  cnicBack: VendorImage | null;
  projects: { id: string; projectCode: string; title: string; status: ProjectStatus }[];
  updatedAt: string;
}
