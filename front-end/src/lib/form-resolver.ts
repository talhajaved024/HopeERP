import { zodResolver } from "@hookform/resolvers/zod";
import type { FieldValues, Resolver } from "react-hook-form";
import type { z } from "zod";

/**
 * `zodResolver` for forms whose field values are plain strings while the shared schema's
 * *input* type is wider (`z.preprocess` makes it `unknown`). The schema from `@hope/shared`
 * stays the single source of validation; only the static field-value type is narrowed, which
 * is sound because every string is a valid input for those fields.
 */
export function schemaResolver<TValues extends FieldValues, TSchema extends z.ZodType<unknown, FieldValues>>(
  schema: TSchema,
): Resolver<TValues, unknown, z.output<TSchema>> {
  return zodResolver(schema) as unknown as Resolver<TValues, unknown, z.output<TSchema>>;
}
