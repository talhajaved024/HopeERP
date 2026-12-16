import { customType } from "drizzle-orm/pg-core";

/**
 * Column types drizzle-kit cannot introspect. Referenced by the generated schema.ts
 * (see scripts/introspect.ts). Money and currency stay strings end-to-end.
 */
export const citext = customType<{ data: string }>({ dataType: () => "citext" });

export const bytea = customType<{ data: Buffer }>({ dataType: () => "bytea" });

/** numeric(14,2) CHECK (>= 0) — decimal string, never a JS number. */
export const moneyAmount = customType<{ data: string }>({ dataType: () => "app.money_amount" });

/** char(3) upper-case ISO-4217. */
export const currencyCode = customType<{ data: string }>({ dataType: () => "app.currency_code" });
