import { readFileSync } from "node:fs";
import path from "node:path";
import { getEnv } from "../../config/env";
import { resolveConfigFile } from "../../config/paths";
import { logger } from "../../lib/logger";
import { renderTemplate, templateAssetPath } from "../../lib/template";
import { canonicalPhone } from "../donors/contacts";
import type { ReceiptDocumentData } from "./repository";
import { stampDataUri } from "./stamp";

const LOGO_TYPES: Record<string, string> = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".svg": "image/svg+xml",
};

let logo: string | undefined;

/**
 * The logo is inlined as a data URI: the PDF renderer has no network access. ORG_LOGO_FILE
 * overrides the HOPE Club logo shipped with the templates (templates/assets/hope-club-logo.png).
 */
export function logoDataUri(): string {
  if (logo !== undefined) return logo;
  logo = "";
  const file = getEnv().org.logoFile;
  const source = file ? resolveConfigFile(file) : templateAssetPath("hope-club-logo.png");
  const type = LOGO_TYPES[path.extname(source).toLowerCase()];
  try {
    if (!type) throw new Error("unsupported logo file type");
    logo = `data:${type};base64,${readFileSync(source).toString("base64")}`;
  } catch (err) {
    logger.warn({ err }, "The logo could not be read; documents are generated without a logo");
  }
  return logo;
}

let stamp: string | undefined;

/** The club's round stamp (stamp.ts), with the number from ORG_PHONE: "+92-326-0666778" → "+92 3260666778". */
export function receiptStampDataUri(): string {
  if (stamp !== undefined) return stamp;
  const digits = getEnv().org.phone.replace(/\D/g, "");
  const contact = digits.startsWith("92") ? `+92 ${digits.slice(2)}` : `+${digits}`;
  stamp = stampDataUri({ logo: logoDataUri(), contact });
  return stamp;
}

const dateFormat = new Intl.DateTimeFormat("en-GB", {
  day: "numeric",
  month: "long",
  year: "numeric",
  timeZone: "UTC",
});

/** `2026-08-03` → `3 August 2026`, without any time-zone shift. */
export function formatDocumentDate(isoDate: string): string {
  return dateFormat.format(new Date(`${isoDate}T00:00:00Z`));
}

/** `150000.00`, `PKR` → `PKR 150,000.00`. Pure string work: money is never a float. */
export function formatDocumentMoney(amount: string, currency: string): string {
  const [whole = "0", fraction = ""] = amount.split(".");
  return `${currency} ${whole.replace(/\B(?=(\d{3})+(?!\d))/g, ",")}.${fraction.padEnd(2, "0")}`;
}

/** `2026-12-15` → `15/12/2026`, as on the club's paper receipt. */
export function formatSlashDate(isoDate: string): string {
  const [year, month, day] = isoDate.slice(0, 10).split("-");
  return `${day}/${month}/${year}`;
}

/** `2000.00` → `2,000`; `2000.50` → `2,000.50` (the currency is in the row's label). */
export function formatReceiptAmount(amount: string): string {
  const [whole = "0", fraction = ""] = amount.split(".");
  const grouped = whole.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return /[1-9]/.test(fraction) ? `${grouped}.${fraction.padEnd(2, "0")}` : grouped;
}

/**
 * As the paper receipt writes it: a Pakistani number without its country code and leading 0
 * ("317 2000678"); any other with its +country code.
 */
export function formatReceiptPhone(phone: string | null): string {
  if (!phone) return "";
  const digits = canonicalPhone(phone);
  if (digits.length === 12 && digits.startsWith("92")) return `${digits.slice(2, 5)} ${digits.slice(5)}`;
  return digits.length >= 8 ? `+${digits}` : phone.trim();
}

const regionNames = new Intl.DisplayNames(["en"], { type: "region" });

/** "PK" → "Pakistan". */
export function countryName(code: string | null): string {
  const trimmed = code?.trim().toUpperCase();
  if (!trimmed) return "";
  try {
    return regionNames.of(trimmed) ?? trimmed;
  } catch {
    return trimmed;
  }
}

/** "Gaza" → "Gaza Project"; several → "Gaza and Thar Water Projects". */
export function sponsoredPhrase(titles: string[]): string {
  const names = [...new Set(titles.map((t) => t.trim()).filter(Boolean))];
  if (names.length === 0) return "";
  const joined = names.length === 1 ? names[0]! : `${names.slice(0, -1).join(", ")} and ${names.at(-1)!}`;
  if (/projects?$/i.test(joined)) return joined;
  return `${joined} ${names.length === 1 ? "Project" : "Projects"}`;
}

/** Shown in an empty cell, as on the paper receipt. */
const BLANK = "-------------------";
const orBlank = (value: string | null | undefined) => (value?.trim() ? value.trim() : BLANK);
const listOrBlank = (values: (string | null)[]) => orBlank([...new Set(values.filter((v): v is string => Boolean(v?.trim())))].join(", "));

/**
 * The receipt as HTML — the same document for the on-screen preview and the PDF. Laid out like
 * the club's paper receipt (owner's sample, 16 Dec 2026).
 */
export function receiptHtml(data: ReceiptDocumentData): string {
  const org = getEnv().org;
  const salutation = data.donorGender === "male" ? "Mr. " : data.donorGender === "female" ? "Ms. " : "";
  const phone = formatReceiptPhone(data.donorPhone);
  const sponsored = sponsoredPhrase(data.projects.map((p) => p.title));
  return renderTemplate("receipt.html", {
    logo: logoDataUri(),
    stamp: receiptStampDataUri(),
    orgFullName: org.fullName,
    orgEmail: org.email,
    orgPhone: org.phone,
    orgWebsite: org.website,
    orgAddress: org.address,
    receiptNo: data.receiptNo,
    issuedOn: formatSlashDate(data.issuedOn),
    voidedReason: data.status === "voided" ? (data.voidedReason ?? "Voided") : "",
    salutation,
    donorName: data.donorName,
    sponsored,
    notSponsored: sponsored ? "" : "yes",
    donorEmail: orBlank(data.donorEmail),
    donorPhone: orBlank(phone),
    donorCountry: orBlank(countryName(data.donorCountry)),
    donorCity: orBlank(data.donorCity),
    projectTitle: listOrBlank(data.projects.map((p) => p.title)),
    projectType: listOrBlank(data.projects.map((p) => p.typeLabel)),
    projectCode: listOrBlank(data.projects.map((p) => p.projectCode)),
    projectLocation: listOrBlank(data.projects.map((p) => p.deploymentArea ?? p.address)),
    currency: data.currency,
    amount: formatReceiptAmount(data.amount),
    paymentMethod: orBlank(data.payment?.methodLabel),
    transactionRef: orBlank(data.payment?.transactionRef),
    paymentDate: data.payment ? formatSlashDate(data.payment.paymentDate) : BLANK,
    receivedBy: data.representativeName ?? data.issuedByName ?? org.name,
  });
}
