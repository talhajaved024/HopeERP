import type { Paginated } from "@hope/shared";
import { signValue, unsignValue } from "./crypto";
import { validationFailed } from "./problem";

/**
 * Keyset pagination with HMAC-signed, opaque cursors (docs/02-backend.md §11).
 * A cursor holds the sort key of the last row returned: [sortValue, id].
 */
export type CursorKey = [sort: string, id: string];

const PURPOSE = "cursor";

export function encodeCursor(scope: string, key: CursorKey): string {
  const payload = Buffer.from(JSON.stringify(key)).toString("base64url");
  return signValue(`${PURPOSE}:${scope}`, payload);
}

export function decodeCursor(scope: string, cursor: string | undefined): CursorKey | undefined {
  if (cursor === undefined) return undefined;
  const payload = unsignValue(`${PURPOSE}:${scope}`, cursor);
  if (payload !== undefined) {
    try {
      const parsed: unknown = JSON.parse(Buffer.from(payload, "base64url").toString("utf8"));
      if (
        Array.isArray(parsed) &&
        parsed.length === 2 &&
        typeof parsed[0] === "string" &&
        typeof parsed[1] === "string"
      ) {
        return [parsed[0], parsed[1]];
      }
    } catch {
      // fall through to the validation error
    }
  }
  throw validationFailed([{ path: "cursor", message: "Invalid cursor" }]);
}

/**
 * Repositories fetch `limit + 1` rows; this trims the extra row and builds the next cursor.
 */
export function toPage<Row, Out>(
  rows: Row[],
  limit: number,
  scope: string,
  keyOf: (row: Row) => CursorKey,
  map: (row: Row) => Out,
): Paginated<Out> {
  const page = rows.slice(0, limit);
  const last = page[page.length - 1];
  const hasMore = rows.length > limit && last !== undefined;
  return {
    data: page.map(map),
    nextCursor: hasMore ? encodeCursor(scope, keyOf(last)) : null,
  };
}
