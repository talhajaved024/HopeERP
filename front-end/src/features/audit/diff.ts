export interface DiffRow {
  field: string;
  before: string | null;
  after: string | null;
  changed: boolean;
}

function show(value: unknown): string | null {
  if (value === undefined || value === null) return null;
  return typeof value === "string" ? value : JSON.stringify(value);
}

/**
 * Field-by-field comparison of an audit entry's before/after snapshots. Changed fields come
 * first; `updated_at` alone is noise, so it sorts last.
 */
export function diffSnapshots(
  before: Record<string, unknown> | null,
  after: Record<string, unknown> | null,
): DiffRow[] {
  const keys = [...new Set([...Object.keys(before ?? {}), ...Object.keys(after ?? {})])];
  const rows = keys.map((field): DiffRow => {
    const b = show(before?.[field]);
    const a = show(after?.[field]);
    return { field, before: b, after: a, changed: before !== null && after !== null ? b !== a : (b ?? a) !== null };
  });
  const rank = (row: DiffRow) => (row.field === "updated_at" ? 2 : row.changed ? 0 : 1);
  return rows.sort((x, y) => rank(x) - rank(y) || x.field.localeCompare(y.field));
}

/** One line for the table: "city, phone" for an update, or the kind of event. */
export function summarizeChange(before: Record<string, unknown> | null, after: Record<string, unknown> | null): string {
  if (before !== null && after !== null) {
    const fields = diffSnapshots(before, after)
      .filter((row) => row.changed && row.field !== "updated_at")
      .map((row) => row.field);
    return fields.length > 0 ? fields.join(", ") : "No field changes";
  }
  return "";
}
