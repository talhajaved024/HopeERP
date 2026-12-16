import { asc, eq } from "drizzle-orm";
import type { CampaignCreate, CampaignUpdate } from "@hope/shared";
import type { Executor } from "../../db/client";
import { campaigns } from "../../db/tables";

export type CampaignRow = typeof campaigns.$inferSelect;

export function listAll(ex: Executor): Promise<CampaignRow[]> {
  return ex.select().from(campaigns).orderBy(asc(campaigns.name)).limit(1000);
}

export async function findById(ex: Executor, id: string): Promise<CampaignRow | undefined> {
  const [row] = await ex.select().from(campaigns).where(eq(campaigns.id, id)).limit(1);
  return row;
}

export async function insert(ex: Executor, input: CampaignCreate): Promise<CampaignRow> {
  const [row] = await ex
    .insert(campaigns)
    .values({
      name: input.name,
      description: input.description ?? null,
      targetAmount: input.targetAmount ?? null,
      currency: input.currency,
      startsOn: input.startsOn ?? null,
      endsOn: input.endsOn ?? null,
    })
    .returning();
  if (!row) throw new Error("Campaign insert returned no row");
  return row;
}

export async function update(
  ex: Executor,
  id: string,
  patch: CampaignUpdate,
): Promise<CampaignRow | undefined> {
  const [row] = await ex
    .update(campaigns)
    .set({
      ...(patch.name !== undefined ? { name: patch.name } : {}),
      ...(patch.description !== undefined ? { description: patch.description } : {}),
      ...(patch.targetAmount !== undefined ? { targetAmount: patch.targetAmount } : {}),
      ...(patch.startsOn !== undefined ? { startsOn: patch.startsOn } : {}),
      ...(patch.endsOn !== undefined ? { endsOn: patch.endsOn } : {}),
    })
    .where(eq(campaigns.id, id))
    .returning();
  return row;
}
