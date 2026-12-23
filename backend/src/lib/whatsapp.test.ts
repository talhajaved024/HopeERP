import { describe, expect, it } from "vitest";
import { HttpProblem } from "./problem";
import { assertNumberOffered, whatixSender, type WhatsappMessage } from "./whatsapp";

const config = { apiUrl: "https://whatix.test/api/external/v1", apiKey: "wxk_test_key_1234567890" };

function fakeFetch(answer: () => Response | Promise<Response>) {
  const calls: { url: string; init: RequestInit }[] = [];
  const impl = (async (url: string | URL, init?: RequestInit) => {
    calls.push({ url: String(url), init: init ?? {} });
    return answer();
  }) as typeof fetch;
  return { calls, impl };
}

const json = (status: number, body: object, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", ...headers } });

const message = {
  to: "923001234567",
  text: "Thank you",
  attachments: [
    { type: "document", mimetype: "application/pdf", filename: "RCPT-2026-000001.pdf", data: Buffer.from("%PDF-1.7 test") },
  ],
  idempotencyKey: "hope-receipt-0f8e1c2a",
} satisfies WhatsappMessage;

describe("whatixSender", () => {
  it("posts one PDF document with the caption, the key in the Authorization header and the Idempotency-Key", async () => {
    const { calls, impl } = fakeFetch(() => json(200, { id: "m1", status: "sent", to: "923001234567", parts: [] }));
    const result = await whatixSender(config, impl).send(message);

    expect(result).toEqual({ id: "m1", status: "sent", replayed: false });
    expect(calls).toHaveLength(1);
    const { url, init } = calls[0]!;
    expect(url).toBe("https://whatix.test/api/external/v1/messages");
    expect(init.method).toBe("POST");
    const headers = init.headers as Record<string, string>;
    expect(headers.Authorization).toBe(`Bearer ${config.apiKey}`);
    expect(headers["Idempotency-Key"]).toBe(message.idempotencyKey);
    expect(headers).not.toHaveProperty("Origin");
    expect(JSON.parse(String(init.body))).toEqual({
      to: "923001234567",
      text: "Thank you",
      attachments: [
        { type: "document", mimetype: "application/pdf", filename: "RCPT-2026-000001.pdf", data: message.attachments[0]!.data.toString("base64") },
      ],
    });
  });

  it("leaves out an empty caption and reports a replayed answer", async () => {
    const { calls, impl } = fakeFetch(() => json(200, { id: "m1", status: "sent" }, { "idempotent-replayed": "true" }));
    const result = await whatixSender(config, impl).send({ ...message, text: "" });
    expect(result.replayed).toBe(true);
    expect(JSON.parse(String(calls[0]!.init.body))).not.toHaveProperty("text");
  });

  it("turns no answer into whatsapp-timeout (safe to retry with the same key)", async () => {
    const { impl } = fakeFetch(() => {
      throw new TypeError("fetch failed");
    });
    const error = await whatixSender(config, impl).send(message).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(HttpProblem);
    expect(error).toMatchObject({ status: 504, slug: "whatsapp-timeout" });
  });

  it("sends photos and videos from the chosen number, each with its own caption", async () => {
    const { calls, impl } = fakeFetch(() => json(200, { id: "m2", status: "partial" }));
    const data = Buffer.from("file");
    const result = await whatixSender(config, impl).send({
      ...message,
      from: "HOPE_OPERATIONS",
      attachments: [
        { type: "image", mimetype: "image/jpeg", data },
        { type: "video", mimetype: "video/mp4", data, caption: "After" },
      ],
    });
    expect(result.status).toBe("partial");
    const body = JSON.parse(String(calls[0]!.init.body));
    expect(body.from).toBe("HOPE_OPERATIONS");
    expect(body.attachments).toEqual([
      { type: "image", mimetype: "image/jpeg", data: data.toString("base64") },
      { type: "video", mimetype: "video/mp4", data: data.toString("base64"), caption: "After" },
    ]);
  });

  const list = {
    numbers: [
      { id: "Hope_club_ads", name: "Hope club ads", default: true, ready: false, limits: { peopleRemaining: 12, resetAt: "2026-12-24T09:15:00.000Z" } },
      { id: "HOPE_OPERATIONS", name: "HOPE OPERATIONS", default: false, ready: true, limits: { peopleRemaining: 150, resetAt: null } },
    ],
  };

  it("lists the numbers to send from, and keeps the list briefly", async () => {
    const { calls, impl } = fakeFetch(() => json(200, list));
    const sender = whatixSender(config, impl);
    expect(await sender.numbers()).toEqual([
      { id: "Hope_club_ads", name: "Hope club ads", isDefault: true, ready: false, peopleRemaining: 12, resetAt: "2026-12-24T09:15:00.000Z" },
      { id: "HOPE_OPERATIONS", name: "HOPE OPERATIONS", isDefault: false, ready: true, peopleRemaining: 150, resetAt: null },
    ]);
    await sender.numbers();
    expect(calls).toHaveLength(1);
    expect(calls[0]!.url).toBe("https://whatix.test/api/external/v1/numbers");
  });

  it("numbers are null, never an error, when the service refuses, is unreachable or lists none; and that is not kept", async () => {
    expect(await whatixSender(config, fakeFetch(() => json(200, { numbers: [] })).impl).numbers()).toBeNull();
    const unreachable = fakeFetch(() => {
      throw new TypeError("fetch failed");
    });
    expect(await whatixSender(config, unreachable.impl).numbers()).toBeNull();
    let up = false;
    const sender = whatixSender(config, fakeFetch(() => (up ? json(200, list) : json(403, { error: "Forbidden." }))).impl);
    expect(await sender.numbers()).toBeNull();
    up = true;
    expect(await sender.numbers()).toHaveLength(2);
  });

  it("accepts only a number on the list, and never guesses when the list can't be read", async () => {
    const sender = whatixSender(config, fakeFetch(() => json(200, list)).impl);
    await expect(assertNumberOffered(sender, "HOPE_OPERATIONS")).resolves.toBeUndefined();
    await expect(assertNumberOffered(sender, "hope_operations")).rejects.toMatchObject({ status: 422 });
    const down = whatixSender(config, fakeFetch(() => json(500, {})).impl);
    await expect(assertNumberOffered(down, undefined)).resolves.toBeUndefined();
    await expect(assertNumberOffered(down, "HOPE_OPERATIONS")).rejects.toMatchObject({ status: 503, slug: "whatsapp-not-connected" });
  });
});
