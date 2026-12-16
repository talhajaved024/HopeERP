interface ParsedSetCookie {
  name: string;
  value: string;
  deleted: boolean;
}

function parseSetCookie(header: string): ParsedSetCookie | null {
  const [pair = "", ...attributes] = header.split(";");
  const index = pair.indexOf("=");
  if (index <= 0) return null;
  const name = pair.slice(0, index).trim();
  const value = pair.slice(index + 1).trim();
  let deleted = value === "";
  for (const attribute of attributes) {
    const [rawKey = "", rawValue = ""] = attribute.split("=");
    const key = rawKey.trim().toLowerCase();
    if (key === "max-age" && Number(rawValue.trim()) <= 0) deleted = true;
    if (key === "expires") {
      const at = Date.parse(rawValue.trim());
      if (!Number.isNaN(at) && at <= Date.now()) deleted = true;
    }
  }
  return { name, value, deleted };
}

/**
 * Applies `Set-Cookie` response headers to a request `Cookie` header, so code that runs
 * later in the same request (Server Components) sees the cookies the API just issued.
 */
export function mergeCookieHeader(cookieHeader: string, setCookies: readonly string[]): string {
  const jar = new Map<string, string>();
  for (const part of cookieHeader.split(";")) {
    const index = part.indexOf("=");
    if (index <= 0) continue;
    jar.set(part.slice(0, index).trim(), part.slice(index + 1).trim());
  }
  for (const header of setCookies) {
    const parsed = parseSetCookie(header);
    if (!parsed) continue;
    if (parsed.deleted) jar.delete(parsed.name);
    else jar.set(parsed.name, parsed.value);
  }
  return [...jar].map(([name, value]) => `${name}=${value}`).join("; ");
}
