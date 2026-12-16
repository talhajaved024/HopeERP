import { describe, expect, it } from "vitest";
import { HttpProblem } from "./problem";
import { whatixSender } from "./whatsapp";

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
  caption: "Thank you",
  pdf: Buffer.from("%PDF-1.7 test"),
  fileName: "RCPT-2026-000001.pdf",
  idempotencyKey: "hope-receipt-0f8e1c2a",
};

describe("whatixSender", () => {
  it("posts one PDF document with the caption, the key in the Authorization header and the Idempotency-Key", async () => {
    const { calls, impl } = fakeFetch(() => json(200, { id: "m1", status: "sent", to: "923001234567", parts: [] }));
    const result = await whatixSender(config, impl).sendDocument(message);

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
        { type: "document", mimetype: "application/pdf", filename: "RCPT-2026-000001.pdf", data: message.pdf.toString("base64") },
      ],
    });
  });

  it("leaves out an empty caption and reports a replayed answer", async () => {
    const { calls, impl } = fakeFetch(() => json(200, { id: "m1", status: "sent" }, { "idempotent-replayed": "true" }));
    const result = await whatixSender(config, impl).sendDocument({ ...message, caption: "" });
    expect(result.replayed).toBe(true);
    expect(JSON.parse(String(calls[0]!.init.body))).not.toHaveProperty("text");
  });

  it("turns no answer into whatsapp-timeout (safe to retry with the same key)", async () => {
    const { impl } = fakeFetch(() => {
      throw new TypeError("fetch failed");
    });
    const error = await whatixSender(config, impl).sendDocument(message).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(HttpProblem);
    expect(error).toMatchObject({ status: 504, slug: "whatsapp-timeout" });
  });

  it("reads readiness and the remaining daily people, and caches it briefly", async () => {
    const { calls, impl } = fakeFetch(() =>
      json(200, { ready: false, limits: { peopleRemaining: 12, resetAt: "2026-12-17T09:15:00.000Z" } }),
    );
    const sender = whatixSender(config, impl);
    expect(await sender.status()).toEqual({ ready: false, peopleRemaining: 12, resetAt: "2026-12-17T09:15:00.000Z" });
    await sender.status();
    expect(calls).toHaveLength(1);
    expect(calls[0]!.url).toBe("https://whatix.test/api/external/v1/status");
  });

  it("status is null, never an error, when the service refuses or is unreachable", async () => {
    expect(await whatixSender(config, fakeFetch(() => json(403, { error: "Forbidden." })).impl).status()).toBeNull();
    const unreachable = fakeFetch(() => {
      throw new TypeError("fetch failed");
    });
    expect(await whatixSender(config, unreachable.impl).status()).toBeNull();
  });
});
