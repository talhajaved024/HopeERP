/**
 * Recognises attack payloads typed into the sign-in fields (email, codes, tokens): SQL / NoSQL /
 * command / template injection, script injection, path traversal. Every query in this
 * application is parameterised and every body is validated, so these cannot do harm — they are
 * detected because *trying* them marks the sender as an attacker.
 *
 * Deliberately conservative: a rule matches only shapes that do not occur in a real email
 * address, code or token (an apostrophe alone, as in o'brien@…, is fine). Passwords are never
 * inspected: they may legitimately contain anything.
 */
const RULES: readonly (readonly [name: string, pattern: RegExp])[] = [
  ["sql_tautology", /['"`]\s*(or|and)\s+['"`]?\w*['"`]?\s*(=|like|<|>)/i],
  ["sql_tautology", /\b(or|and)\s+\d+\s*=\s*\d+/i],
  ["sql_union", /\bunion\b[\s\S]{0,20}\bselect\b/i],
  ["sql_statement", /;\s*(select|insert|update|delete|drop|alter|create|truncate|exec|execute|shutdown)\b/i],
  ["sql_comment", /('|")\s*(--|#|\/\*)/],
  ["sql_function", /\b(sleep|benchmark|pg_sleep|waitfor\s+delay|load_file|xp_cmdshell)\s*\(?/i],
  ["sql_catalog", /\b(information_schema|pg_catalog|sysobjects|mysql\.user)\b/i],
  ["nosql_operator", /\$(ne|gt|gte|lt|lte|regex|where|or|and|in|nin|exists)\b/i],
  ["script_injection", /<\s*(script|img|svg|iframe|body|object)\b|javascript\s*:|\bon(error|load|mouseover)\s*=/i],
  ["template_injection", /\{\{[\s\S]*\}\}|\$\{[\s\S]*\}|<%[\s\S]*%>/],
  ["path_traversal", /(\.\.[/\\])|(%2e%2e(%2f|%5c|\/|\\))/i],
  ["command_injection", /(;|\||&&|`|\$\()\s*(cat|ls|id|whoami|wget|curl|nc|bash|sh|powershell|ping)\b/i],
  // eslint-disable-next-line no-control-regex -- a raw NUL byte is exactly what this rule looks for
  ["null_byte", /%00|\u0000/],
  ["ldap_injection", /\*\)\s*\(|\)\s*\(\s*\|/],
];

/** Fields of public auth requests that are inspected (never `password` / `currentPassword`). */
export const INSPECTED_FIELDS = ["email", "code", "ticket", "token"] as const;

export function detectProbe(value: string): string | null {
  if (value.length === 0) return null;
  for (const [name, pattern] of RULES) if (pattern.test(value)) return name;
  return null;
}

export interface Probe {
  field: string;
  rule: string;
  /** How long the value was, as a range: enough to tell a short payload from a pasted blob. */
  length: string;
}

/** `1-16`, `17-64`, `65-256` or `257+` characters. */
export function lengthBucket(length: number): string {
  if (length <= 16) return "1-16";
  if (length <= 64) return "17-64";
  if (length <= 256) return "65-256";
  return "257+";
}

/**
 * First probe in the inspected fields of a request body: which field, which rule, how long.
 *
 * Never the value itself (security assessment SEC-006). A rule can match a mistyped or pasted
 * sign-in code, ticket or token, and a copy of it in the event log would be a second place where
 * authentication data is kept. The rule and the field are what the operator acts on.
 */
export function probeInBody(body: unknown): Probe | null {
  if (!body || typeof body !== "object") return null;
  for (const field of INSPECTED_FIELDS) {
    const value = (body as Record<string, unknown>)[field];
    if (typeof value === "string") {
      const rule = detectProbe(value);
      if (rule) return { field, rule, length: lengthBucket(value.length) };
    } else if (value !== undefined && value !== null && typeof value === "object") {
      // `{"email": {"$ne": null}}` — an object where a string belongs (NoSQL-style).
      return { field, rule: "nosql_operator", length: lengthBucket(JSON.stringify(value).length) };
    }
  }
  return null;
}

/** What is stored for a probe: `sql_tautology in email (1-16 characters)`. */
export const describeProbe = (probe: Probe) => `${probe.rule} in ${probe.field} (${probe.length} characters)`;

/** A short, printable copy of request metadata (path, user agent), safe to store and show. */
export function cleanSample(value: string, max = 160): string {
  return value.replace(/[^\x20-\x7e]/g, "?").slice(0, max);
}
