import type { Campaign, CampaignCreate, CampaignUpdate } from "@hope/shared";
import { db } from "../../db/client";
import { withAuditTx, type Actor } from "../../db/tx";
import { toIso } from "../../lib/dates";
import { notFound } from "../../lib/problem";
import * as repo from "./repository";
import type { CampaignRow } from "./repository";

function toCampaign(row: CampaignRow): Campaign {
  return {
    id: row.id,
    name: row.name,
    description: row.description,
    targetAmount: row.targetAmount,
    currency: row.currency,
    startsOn: row.startsOn,
    endsOn: row.endsOn,
    createdAt: toIso(row.createdAt),
    updatedAt: toIso(row.updatedAt),
  };
}

export async function listCampaigns(): Promise<Campaign[]> {
  return (await repo.listAll(db)).map(toCampaign);
}

export function createCampaign(input: CampaignCreate, actor: Actor): Promise<Campaign> {
  return withAuditTx(actor, async (tx) => toCampaign(await repo.insert(tx, input)));
}

export function updateCampaign(id: string, patch: CampaignUpdate, actor: Actor): Promise<Campaign> {
  return withAuditTx(actor, async (tx) => {
    const row = await repo.update(tx, id, patch);
    if (!row) throw notFound("Campaign");
    return toCampaign(row);
  });
}
