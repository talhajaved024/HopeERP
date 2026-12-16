import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { memoryStorage } from "../../test/helpers";
import { ABANDONED_AFTER_MS, purgeAbandonedUploads } from "./quarantine-sweep";
import { getStorage, setStorage, type ObjectStorage } from "./storage";

const day = ABANDONED_AFTER_MS;
const now = new Date("2026-11-27T12:00:00Z");
const ago = (ms: number) => new Date(now.getTime() - ms);
const png = Buffer.from("89504e47", "hex");

describe("abandoned-upload sweep", () => {
  let memory: ReturnType<typeof memoryStorage>;
  let previous: ObjectStorage;
  beforeEach(() => {
    previous = getStorage();
    memory = memoryStorage();
    setStorage(memory.storage);
  });
  afterEach(() => setStorage(previous));

  const add = (key: string, age: number) => memory.objects.set(key, { body: png, contentType: "image/png", lastModified: ago(age) });

  it("deletes quarantined uploads older than a day, and nothing else", async () => {
    add("quarantine/avatars/old", day + 60_000);
    add("quarantine/p1/before/old", 3 * day);
    add("quarantine/avatars/fresh", 5 * 60_000); // an upload still being saved
    add("avatars/u1/published.webp", 30 * day); // published avatar
    add("projects/p1/i1/1200.webp", 30 * day); // published photo
    add("receipts/2026/r1.pdf", 30 * day); // receipt: irreplaceable

    expect(await purgeAbandonedUploads(now)).toEqual({ deleted: 2, failed: 0 });
    expect([...memory.objects.keys()].sort()).toEqual([
      "avatars/u1/published.webp",
      "projects/p1/i1/1200.webp",
      "quarantine/avatars/fresh",
      "receipts/2026/r1.pdf",
    ]);
  });

  it("never deletes outside quarantine/, whatever the storage lists", async () => {
    add("receipts/2026/r1.pdf", 30 * day);
    const removed: string[] = [];
    setStorage({
      ...memory.storage,
      listKeysOlderThan: async () => ["receipts/2026/r1.pdf", "quarantine/../receipts/x", "quarantine/avatars/old"],
      remove: async (key) => void removed.push(key),
    });
    expect(await purgeAbandonedUploads(now)).toEqual({ deleted: 1, failed: 0 });
    expect(removed).toEqual(["quarantine/avatars/old"]);
  });

  it("counts failures and carries on (the next run retries them)", async () => {
    add("quarantine/avatars/a", 2 * day);
    add("quarantine/avatars/b", 2 * day);
    setStorage({
      ...memory.storage,
      remove: async (key) => {
        if (key.endsWith("/a")) throw new Error("storage briefly unavailable");
        memory.objects.delete(key);
      },
    });
    expect(await purgeAbandonedUploads(now)).toEqual({ deleted: 1, failed: 1 });
  });

  it("is a no-op for storage that cannot list", async () => {
    const { listKeysOlderThan: _omit, ...withoutListing } = memory.storage;
    setStorage(withoutListing);
    expect(await purgeAbandonedUploads(now)).toMatchObject({ deleted: 0, skipped: "storage cannot list" });
  });
});
