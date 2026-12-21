import { createHmac, hkdfSync } from "node:crypto";
import { getEnv } from "../../config/env";
import { decryptField, encryptField } from "../../lib/crypto";

/**
 * Donor email and phone are personal data: stored only encrypted (AES-256-GCM, the field key
 * that also protects beneficiary contacts and TOTP secrets — migration 0013). Exact lookups
 * (duplicate email, import matching, searching by a full email or phone number) use a keyed
 * HMAC "blind index" instead, so the database never holds a readable address or number.
 */
let lookupKey: Buffer | undefined;

function key(): Buffer {
  lookupKey ??= Buffer.from(hkdfSync("sha256", getEnv().fieldEncryptionKey, Buffer.alloc(0), "hope-erp donor contact lookup v1", 32));
  return lookupKey;
}

export const normaliseEmail = (email: string) => email.trim().toLowerCase();
/** Digits only. Used to decide whether a search text is long enough to be a phone number. */
export const normalisePhone = (phone: string) => phone.replace(/\D/g, "");

/**
 * One form per phone number, so the same number typed differently is one number (owner's rule,
 * 16 Dec 2026: one active donor per phone number). International digits without "+":
 *  - "+92 300 1234567", "92-300-1234567", "0092 300 1234567" → 923001234567
 *  - "0300 1234567" (national format) → 923001234567: a number without a country code is
 *    taken as Pakistani, the club's country.
 *  - "300 1234567" (a mobile number without its leading 0) → 923001234567
 *  - "+44 20 7946 0958" → 442079460958
 */
export function canonicalPhone(phone: string): string {
  const trimmed = phone.trim();
  const digits = normalisePhone(trimmed);
  if (trimmed.startsWith("+")) return digits;
  if (digits.startsWith("00")) return digits.slice(2);
  if (digits.startsWith("0")) return `92${digits.slice(1)}`;
  if (digits.length === 10 && digits.startsWith("3")) return `92${digits}`;
  return digits;
}

/**
 * The number as WhatsApp addresses it (country code and number, digits only), or null when the
 * text cannot be a full international number (8 to 15 digits, ITU E.164).
 */
export function whatsappNumber(phone: string | null | undefined): string | null {
  if (!phone) return null;
  const digits = canonicalPhone(phone);
  return /^[1-9]\d{7,14}$/.test(digits) ? digits : null;
}

/**
 * "+92 300 1234567" for a Pakistani mobile number, "+442079460958" otherwise. Masked, the middle
 * is hidden: "+92 300 ••• 4567", "+44207 ••• 0958" (enough to recognise the number).
 */
export function displayPhone(digits: string, masked: boolean): string {
  const pakistani = digits.length === 12 && digits.startsWith("92");
  if (!masked) return pakistani ? `+92 ${digits.slice(2, 5)} ${digits.slice(5)}` : `+${digits}`;
  const last = digits.slice(-4);
  return pakistani ? `+92 ${digits.slice(2, 5)} ••• ${last}` : `+${digits.slice(0, Math.max(2, digits.length - 7))} ••• ${last}`;
}

export const emailLookup = (email: string): Buffer =>
  createHmac("sha256", key()).update(`email:${normaliseEmail(email)}`).digest();
export const phoneLookup = (phone: string): Buffer =>
  createHmac("sha256", key()).update(`phone:${canonicalPhone(phone)}`).digest();

/** Keyed hash of a submitted form (create_requests): compares two requests without storing either. */
export const requestLookup = (body: string): Buffer =>
  createHmac("sha256", key()).update(`request:${body}`).digest();

/** Keyed hash of a portal setup code (donor_access_codes): the code is never stored. */
export const accessCodeLookup = (code: string): Buffer =>
  createHmac("sha256", key()).update(`access-code:${code}`).digest();

const GMAIL_DOMAINS = new Set(["gmail.com", "googlemail.com"]);

/** An address Google itself hosts as a Gmail mailbox (not a Workspace domain). */
export function isGmailAddress(email: string): boolean {
  const normalised = normaliseEmail(email);
  return GMAIL_DOMAINS.has(normalised.slice(normalised.lastIndexOf("@") + 1));
}

/**
 * The mailbox an address delivers to, for "one donor account per mailbox" (migration 0038).
 * Gmail ignores dots and anything after "+" in the part before the @, and googlemail.com is the
 * same service: "Ali.Khan+hope@googlemail.com" and "alikhan@gmail.com" are one inbox. Other
 * providers have their own rules, so their addresses are only trimmed and lower-cased.
 */
export function canonicalEmail(email: string): string {
  const normalised = normaliseEmail(email);
  if (!isGmailAddress(normalised)) return normalised;
  const local = normalised.slice(0, normalised.lastIndexOf("@"));
  const mailbox = (local.split("+")[0] ?? "").replace(/\./g, "");
  return mailbox ? `${mailbox}@gmail.com` : normalised;
}

/** Blind index of the mailbox: what donor accounts are unique by and looked up by. */
export const mailboxLookup = (email: string): Buffer =>
  createHmac("sha256", key()).update(`mailbox:${canonicalEmail(email)}`).digest();

export interface SealedContacts {
  emailEnc?: Buffer | null;
  emailHash?: Buffer | null;
  phoneEnc?: Buffer | null;
  phoneHash?: Buffer | null;
}

/** Column values for the given fields; a field left `undefined` is not touched. */
export function sealContacts(input: { email?: string | null; phone?: string | null }): SealedContacts {
  const sealed: SealedContacts = {};
  if (input.email !== undefined) {
    const email = input.email ? normaliseEmail(input.email) : null;
    sealed.emailEnc = email ? encryptField(email) : null;
    sealed.emailHash = email ? emailLookup(email) : null;
  }
  if (input.phone !== undefined) {
    sealed.phoneEnc = input.phone ? encryptField(input.phone) : null;
    sealed.phoneHash = input.phone ? phoneLookup(input.phone) : null;
  }
  return sealed;
}

export const openField = (value: Buffer | null | undefined): string | null => (value ? decryptField(value) : null);

/** Plain email and phone of a donor row, for users allowed to see them. */
export function openContacts(row: { emailEnc: Buffer | null; phoneEnc: Buffer | null }): { email: string | null; phone: string | null } {
  return { email: openField(row.emailEnc), phone: openField(row.phoneEnc) };
}
