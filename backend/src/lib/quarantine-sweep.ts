import { logger } from "./logger";
import { getStorage, isStorageConfigured } from "./storage";

/**
 * Browser uploads (avatars, project photos) land under `quarantine/` and are moved out (checked
 * and re-encoded) when the user saves. An upload that is never saved — a picture chosen, then the
 * form closed — would otherwise stay there for ever. This maintenance task deletes them.
 *
 * Safety: only keys under `quarantine/`, and only those untouched for ABANDONED_AFTER_MS. Upload
 * URLs are valid for 5 minutes and processing takes seconds, so nothing that is still in use can
 * be removed. Receipts, reports, published photos and avatars live outside `quarantine/` and are
 * never listed. The bucket can also expire the prefix itself (docs/deployment-vps.md §8A).
 *
 * Cost: bounded per run (MAX_PER_RUN deletions, at most 20 list pages), single deletes with a
 * small concurrency (every S3-compatible store supports them), every SWEEP_EVERY_MS.
 */
export const QUARANTINE_PREFIX = "quarantine/";
export const ABANDONED_AFTER_MS = 24 * 60 * 60_000;
export const SWEEP_EVERY_MS = 6 * 60 * 60_000;
const MAX_PER_RUN = 5000;
const CONCURRENCY = 8;

export interface SweepResult {
  deleted: number;
  failed: number;
  skipped?: "storage not configured" | "storage cannot list";
}

export async function purgeAbandonedUploads(now: Date = new Date()): Promise<SweepResult> {
  if (!isStorageConfigured()) return { deleted: 0, failed: 0, skipped: "storage not configured" };
  const storage = getStorage();
  if (!storage.listKeysOlderThan) return { deleted: 0, failed: 0, skipped: "storage cannot list" };

  const cutoff = new Date(now.getTime() - ABANDONED_AFTER_MS);
  const listed = await storage.listKeysOlderThan(QUARANTINE_PREFIX, cutoff, MAX_PER_RUN);
  // Defence in depth: whatever the store returned, only ever delete inside quarantine/.
  const keys = listed.filter((key) => key.startsWith(QUARANTINE_PREFIX) && !key.includes(".."));

  let deleted = 0;
  let failed = 0;
  let next = 0;
  const work = async () => {
    while (next < keys.length) {
      const key = keys[next++] as string;
      try {
        await storage.remove(key);
        deleted += 1;
      } catch {
        failed += 1; // retried by the next run
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(CONCURRENCY, keys.length) }, work));
  // Counts only: keys contain user and project ids.
  if (deleted > 0 || failed > 0) logger.info({ deleted, failed }, "abandoned uploads removed from quarantine");
  return { deleted, failed };
}
