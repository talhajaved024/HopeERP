import {
  emailSchema,
  IMPORT_COLUMNS,
  MONEY_REGEX,
  PHONE_REGEX,
  type ImportColumn,
  type LookupOption,
  type PaymentMethod,
} from "@hope/shared";
import { money } from "../../lib/money";

export type RawRow = Record<ImportColumn, string>;

/** `Donor Name` / `donor-name` / ` DONOR_NAME ` → `donor_name`. */
const headerKey = (header: string) =>
  header
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_|_$/g, "");

/** Maps the file's header row to our columns. Returns the column for each position (or null). */
export function mapHeaders(headers: string[]): { columns: (ImportColumn | null)[]; missing: string[] } {
  const lookup = new Map<string, ImportColumn>();
  for (const column of IMPORT_COLUMNS) {
    lookup.set(column.key, column.key);
    for (const alias of column.aliases) lookup.set(alias, column.key);
  }
  const seen = new Set<ImportColumn>();
  const columns = headers.map((header) => {
    const column = lookup.get(headerKey(header)) ?? null;
    // The first occurrence wins; a repeated column is ignored rather than overwriting it.
    if (column === null || seen.has(column)) return null;
    seen.add(column);
    return column;
  });
  const missing = IMPORT_COLUMNS.filter((c) => c.required && !seen.has(c.key)).map((c) => c.label);
  return { columns, missing };
}

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];

function isoDate(year: number, month: number, day: number): string | null {
  const date = new Date(Date.UTC(year, month - 1, day));
  const real = date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
  if (!real || year < 1990 || year > 2100) return null;
  return `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

/**
 * Accepts `2026-08-03`, `03/08/2026`, `3-8-2026`, `3.8.26` and `3 Aug 2026`. Numeric dates are
 * read DAY FIRST (the convention in Pakistan); a date that is impossible that way is rejected
 * rather than silently re-read month first.
 */
export function parseDate(input: string): string | null {
  const text = input.trim();
  let m = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(text);
  if (m) return isoDate(Number(m[1]), Number(m[2]), Number(m[3]));
  m = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2}|\d{4})$/.exec(text);
  if (m) {
    const year = (m[3] ?? "").length === 2 ? 2000 + Number(m[3]) : Number(m[3]);
    return isoDate(year, Number(m[2]), Number(m[1]));
  }
  m = /^(\d{1,2})[\s-]([A-Za-z]{3,9})[\s,-]+(\d{4})$/.exec(text);
  if (m) {
    const month = MONTHS.indexOf((m[2] ?? "").slice(0, 3).toLowerCase());
    return month === -1 ? null : isoDate(Number(m[3]), month + 1, Number(m[1]));
  }
  return null;
}

/** `1,50,000` / `Rs. 150000.5` / `PKR 150,000.00` → `150000.50`. Null when not a positive amount. */
export function parseAmount(input: string): string | null {
  const cleaned = input.replace(/[,\s]/g, "").replace(/^(rs\.?|pkr|usd|gbp|eur|aed|sar|[$£€])/i, "").replace(/\/-$/, "");
  if (!MONEY_REGEX.test(cleaned)) return null;
  const value = money(cleaned);
  return value.greaterThan(0) ? value.toFixed(2) : null;
}

const COUNTRY_NAMES: Record<string, string> = {
  pakistan: "PK", "united kingdom": "GB", uk: "GB", england: "GB", "great britain": "GB",
  "united states": "US", usa: "US", "united states of america": "US", america: "US",
  "united arab emirates": "AE", uae: "AE", "saudi arabia": "SA", ksa: "SA", canada: "CA",
  australia: "AU", germany: "DE", france: "FR", qatar: "QA", kuwait: "KW", oman: "OM",
  bahrain: "BH", turkey: "TR", malaysia: "MY", india: "IN", bangladesh: "BD",
};

/** ISO-3166 alpha-2, from a code or a common English name. Null when not recognised. */
export function parseCountry(input: string): string | null {
  const text = input.trim();
  if (/^[A-Za-z]{2}$/.test(text)) return text.toUpperCase();
  return COUNTRY_NAMES[text.toLowerCase().replace(/\./g, "")] ?? null;
}

/**
 * Keeps digits, spaces, brackets, dashes and a leading +. `00` becomes `+`, and a Pakistani
 * mobile written locally (`0300 1234567`) gets its country code when the donor is in Pakistan
 * or has no country. Null when what is left is not a plausible phone number.
 */
export function parsePhone(input: string, country: string | null): string | null {
  let text = input.trim().replace(/[.\u00a0]/g, " ").replace(/\s+/g, " ");
  if (text.startsWith("00")) text = `+${text.slice(2)}`;
  const digits = text.replace(/\D/g, "");
  if (/^03\d{9}$/.test(digits) && !text.startsWith("+") && (country === null || country === "PK")) {
    text = `+92 ${digits.slice(1, 4)} ${digits.slice(4)}`;
  }
  return PHONE_REGEX.test(text) ? text : null;
}

const METHOD_WORDS: [RegExp, PaymentMethod][] = [
  [/bank|transfer|wire|ibft|deposit/, "bank_transfer"],
  [/card|visa|master/, "card"],
  [/cash/, "cash"],
  [/che(que|ck)/, "cheque"],
  [/online|gateway|easypaisa|jazz|paypal|stripe/, "online_gateway"],
];

/**
 * Maps spreadsheet wording onto one of the payment methods in the database (app.payment_methods):
 * its code or label, then everyday words for the usual methods (only if that method exists),
 * then "other".
 */
export function parseMethod(input: string, methods: readonly LookupOption[]): PaymentMethod {
  const text = input.trim().toLowerCase();
  const exact = methods.find((m) => m.code === text || m.label.toLowerCase() === text);
  if (exact) return exact.code;
  const known = new Set(methods.map((m) => m.code));
  const guess = METHOD_WORDS.find(([pattern, code]) => known.has(code) && pattern.test(text));
  if (guess) return guess[1];
  return known.has("other") ? "other" : (methods[0]?.code ?? "other");
}

/** The cleaned values of one row, exactly as they will be written at commit. */
export interface NormalizedRow {
  donor: { fullName: string; email: string | null; phone: string | null; city: string | null; country: string | null };
  donation: { donationDate: string; amount: string; currency: string; purpose: string | null };
  payment: { method: PaymentMethod; amount: string; paymentDate: string; transactionRef: string | null } | null;
}

export type RowAnalysis =
  | { ok: true; row: NormalizedRow; donorKey: string; warnings: number }
  | { ok: false; reason: string };

const text = (value: string, max: number) => value.trim().replace(/\s+/g, " ").slice(0, max) || null;

/**
 * Step 2 of the import (docs/03-database.md §9): trim, normalise, parse, and say exactly why a
 * row cannot be imported. A row is rejected when money, dates or identity are unreadable;
 * optional contact details that cannot be read are dropped and counted as a warning instead.
 */
export function analyseRow(raw: RawRow, today: string, methods: readonly LookupOption[]): RowAnalysis {
  let warnings = 0;
  const fullName = text(raw.donor_name, 200);
  if (!fullName || fullName.length < 2) return { ok: false, reason: "Donor name is missing" };
  if (fullName.length > 160) return { ok: false, reason: "Donor name is longer than 160 characters" };

  let email: string | null = null;
  if (raw.email.trim() !== "") {
    const parsed = emailSchema.safeParse(raw.email);
    if (!parsed.success) return { ok: false, reason: `Email "${raw.email.trim()}" is not valid` };
    email = parsed.data;
  }

  let country: string | null = null;
  if (raw.country.trim() !== "") {
    country = parseCountry(raw.country);
    if (country === null) warnings += 1;
  }
  let phone: string | null = null;
  if (raw.phone.trim() !== "") {
    phone = parsePhone(raw.phone, country);
    if (phone === null) warnings += 1;
  }

  const donationDate = parseDate(raw.donation_date);
  if (!donationDate) return { ok: false, reason: `Donation date "${raw.donation_date.trim()}" is not a date (use DD/MM/YYYY)` };
  if (donationDate > today) return { ok: false, reason: "Donation date is in the future" };

  const amount = parseAmount(raw.amount);
  if (!amount) return { ok: false, reason: `Amount "${raw.amount.trim()}" is not a positive amount` };

  const currency = raw.currency.trim() === "" ? "PKR" : raw.currency.trim().toUpperCase();
  if (!/^[A-Z]{3}$/.test(currency)) return { ok: false, reason: `Currency "${raw.currency.trim()}" is not a 3-letter code` };

  let payment: NormalizedRow["payment"] = null;
  if (raw.payment_amount.trim() !== "") {
    const paid = parseAmount(raw.payment_amount);
    if (!paid) return { ok: false, reason: `Payment amount "${raw.payment_amount.trim()}" is not a positive amount` };
    if (money(paid).greaterThan(amount)) return { ok: false, reason: "Payment amount is more than the donation amount" };
    const paymentDate = raw.payment_date.trim() === "" ? donationDate : parseDate(raw.payment_date);
    if (!paymentDate) return { ok: false, reason: `Payment date "${raw.payment_date.trim()}" is not a date (use DD/MM/YYYY)` };
    if (paymentDate > today) return { ok: false, reason: "Payment date is in the future" };
    payment = {
      method: parseMethod(raw.payment_method, methods),
      amount: paid,
      paymentDate,
      transactionRef: text(raw.transaction_ref, 120),
    };
  } else if (raw.payment_method.trim() !== "" || raw.payment_date.trim() !== "" || raw.transaction_ref.trim() !== "") {
    return { ok: false, reason: "Payment details are given without a payment amount" };
  }

  return {
    ok: true,
    warnings,
    // One donor per email; without an email, per name + phone.
    donorKey: email ? `email:${email}` : `name:${fullName.toLowerCase()}|${phone ?? ""}`,
    row: {
      donor: { fullName, email, phone, city: text(raw.city, 120), country },
      donation: { donationDate, amount, currency, purpose: text(raw.purpose, 500) },
      payment,
    },
  };
}
