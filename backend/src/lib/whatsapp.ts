import type { WhatsappNumber } from "@hope/shared";
import { getEnv } from "../config/env";
import { logger } from "./logger";
import { HttpProblem, validationFailed } from "./problem";

/**
 * WhatsApp sending through the club's "Whatix" service (owner's request, 16 Dec 2026).
 * Whatix sends from the club's WhatsApp numbers (since 23 Dec 2026 the caller chooses which one);
 * its API is documented in the Whatix project (backend/EXTERNAL_API.md). Rules that matter here:
 *  - server to server only: the key never reaches a browser, and Node's fetch sends no Origin;
 *  - every send carries an Idempotency-Key: asked again with the same key, Whatix answers with the
 *    first result and never sends twice;
 *  - Whatix limits how many different people the number may message per day (WhatsApp bans
 *    numbers that message many strangers), so a 429 is normal and is shown to staff as such.
 * Tests and the browser-test stack replace the sender with setWhatsappSender, so they never reach
 * the real service.
 */

export type WhatsappAttachment =
  | { type: "document"; mimetype: "application/pdf"; data: Buffer; filename: string }
  | { type: "image"; mimetype: "image/jpeg" | "image/png" | "image/webp"; data: Buffer; caption?: string }
  | { type: "video"; mimetype: "video/mp4"; data: Buffer; caption?: string };

export interface WhatsappMessage {
  /** An id from numbers(). Left out: the service's default number sends. */
  from?: string;
  /** International digits without "+": 923001234567. */
  to: string;
  /** The message, or with attachments the caption of the first one; may be empty. */
  text: string;
  /** At most 10, sent in this order. */
  attachments: WhatsappAttachment[];
  /** 8–100 characters of letters, digits, "_-.:". A retry keeps the same key and the same `from`. */
  idempotencyKey: string;
}

export interface WhatsappSendResult {
  /** Whatix's id of the message. */
  id: string;
  status: "sent" | "partial";
  /** Whatix answered with the result of an earlier request with the same key. */
  replayed: boolean;
}

export interface WhatsappSender {
  /**
   * Throws an HttpProblem (slug whatsapp-*) when nothing was sent or the outcome is unknown.
   * `timeoutMs`: only for background jobs; the default fits inside a request.
   */
  send(message: WhatsappMessage, timeoutMs?: number): Promise<WhatsappSendResult>;
  /** The numbers the club can send from. Null when the service did not answer. Never throws. */
  numbers(): Promise<WhatsappNumber[] | null>;
}

/** Under the portal's 30-second proxy timeout, so the answer always reaches the browser. */
const SEND_TIMEOUT_MS = 25_000;
const NUMBERS_TIMEOUT_MS = 5_000;
/** The longest the service allows its list to be kept. */
const NUMBERS_CACHE_MS = 30_000;

const retryAfterOf = (headers: Headers, fallback: number) => {
  const seconds = Number(headers.get("retry-after"));
  return String(Number.isFinite(seconds) && seconds > 0 ? Math.ceil(seconds) : fallback);
};

export const whatsappNotConfigured = () =>
  new HttpProblem({
    status: 503,
    slug: "whatsapp-not-configured",
    title: "WhatsApp sending is not set up",
    detail: "Nothing can be sent on WhatsApp yet. Ask an administrator to set up the WhatsApp service.",
  });

/** Whatix's error text, trimmed: it is shown to staff, never to donors. */
async function whatixError(response: Response): Promise<string | undefined> {
  try {
    const body = (await response.json()) as { error?: unknown };
    return typeof body.error === "string" ? body.error.slice(0, 300) : undefined;
  } catch {
    return undefined;
  }
}

/** Maps a Whatix answer that is not a success to the portal's problem (see shared/receipts.ts). */
export async function problemFromWhatix(response: Response): Promise<HttpProblem> {
  const { status, headers } = response;
  if (status === 502) {
    let state: unknown;
    try {
      state = ((await response.json()) as { status?: unknown }).status;
    } catch {
      state = undefined;
    }
    if (state === "failed") {
      return new HttpProblem({
        status: 502,
        slug: "whatsapp-failed",
        title: "The message was not sent",
        detail: "WhatsApp did not accept the message, and nothing was sent. You can try again.",
      });
    }
    return new HttpProblem({
      status: 502,
      slug: "whatsapp-unconfirmed",
      title: "Not sure the message arrived",
      detail: "The WhatsApp service was interrupted while sending. Check with the donor before sending it again.",
    });
  }
  if (status === 401 || status === 403) {
    logger.error({ whatixStatus: status }, "Whatix refused the WhatsApp API key or this server's address");
    return new HttpProblem({
      status: 503,
      slug: "whatsapp-not-configured",
      title: "WhatsApp sending is not set up correctly",
      detail: "The WhatsApp service refused this server. Ask an administrator to check the WhatsApp settings.",
    });
  }
  if (status === 409) {
    return new HttpProblem({
      status: 409,
      slug: "whatsapp-in-progress",
      title: "Still sending",
      detail: "This message is still being sent. Wait a moment and try again.",
      headers: { "Retry-After": retryAfterOf(headers, 5) },
    });
  }
  if (status === 422) {
    // The same Idempotency-Key with a different message: an earlier attempt of this send (with
    // another caption or from another number) reached the service, and may have been delivered.
    return new HttpProblem({
      status: 502,
      slug: "whatsapp-unconfirmed",
      title: "Not sure the message arrived",
      detail: "An earlier attempt to send this message may have been delivered. Check with the donor before sending it again.",
    });
  }
  if (status === 429) {
    return new HttpProblem({
      status: 429,
      slug: "whatsapp-limit",
      title: "WhatsApp sending limit reached",
      detail: "This WhatsApp number has reached its sending limit for now. Try again later, or send from another number.",
      headers: { "Retry-After": retryAfterOf(headers, 60) },
    });
  }
  if (status === 503) {
    return new HttpProblem({
      status: 503,
      slug: "whatsapp-not-connected",
      title: "WhatsApp is not connected",
      detail: "This WhatsApp number is offline or busy. Try again in a few minutes, or send from another number.",
      headers: { "Retry-After": retryAfterOf(headers, 60) },
    });
  }
  const reason = await whatixError(response);
  if (status === 400) {
    return new HttpProblem({
      status: 422,
      slug: "whatsapp-rejected",
      title: "WhatsApp refused the message",
      detail: reason ? `The WhatsApp service said: ${reason}` : "The WhatsApp service refused the number or the message.",
    });
  }
  logger.error({ whatixStatus: status, reason }, "Unexpected answer from Whatix");
  return new HttpProblem({
    status: 502,
    slug: "whatsapp-failed",
    title: "The message was not sent",
    detail: "The WhatsApp service gave an unexpected answer, and nothing was sent. Try again, or tell an administrator if it keeps happening.",
  });
}

const timedOut = () =>
  new HttpProblem({
    status: 504,
    slug: "whatsapp-timeout",
    title: "No answer from WhatsApp",
    detail: "The WhatsApp service did not answer in time. Trying again is safe: the message is never sent twice.",
  });

export function whatixSender(config: { apiUrl: string; apiKey: string }, fetchImpl: typeof fetch = fetch): WhatsappSender {
  const authorization = `Bearer ${config.apiKey}`;
  let cached: { at: number; value: WhatsappNumber[] } | undefined;

  return {
    async send(message, timeoutMs = SEND_TIMEOUT_MS) {
      let response: Response;
      try {
        response = await fetchImpl(`${config.apiUrl}/messages`, {
          method: "POST",
          headers: {
            Authorization: authorization,
            "Content-Type": "application/json",
            "Idempotency-Key": message.idempotencyKey,
          },
          body: JSON.stringify({
            ...(message.from !== undefined ? { from: message.from } : {}),
            to: message.to,
            ...(message.text ? { text: message.text } : {}),
            attachments: message.attachments.map((file) => ({ ...file, data: file.data.toString("base64") })),
          }),
          signal: AbortSignal.timeout(timeoutMs),
          redirect: "error",
        });
      } catch (err) {
        logger.warn({ err: err instanceof Error ? err.message : String(err) }, "Whatix send: no answer");
        throw timedOut();
      }
      if (response.status !== 200) throw await problemFromWhatix(response);
      const body = (await response.json()) as { id?: unknown; status?: unknown };
      return {
        id: typeof body.id === "string" ? body.id : "",
        status: body.status === "partial" ? "partial" : "sent",
        replayed: response.headers.get("idempotent-replayed") === "true",
      };
    },

    async numbers() {
      if (cached && Date.now() - cached.at < NUMBERS_CACHE_MS) return cached.value;
      try {
        const response = await fetchImpl(`${config.apiUrl}/numbers`, {
          headers: { Authorization: authorization },
          signal: AbortSignal.timeout(NUMBERS_TIMEOUT_MS),
          redirect: "error",
        });
        if (!response.ok) {
          logger.warn({ whatixStatus: response.status }, "Whatix numbers: not available");
          return null;
        }
        const value = parseNumbers(await response.json());
        // An empty list is no answer: there is nothing to choose from.
        if (value.length === 0) return null;
        cached = { at: Date.now(), value };
        return value;
      } catch (err) {
        logger.warn({ err: err instanceof Error ? err.message : String(err) }, "Whatix numbers: no answer");
        return null;
      }
    },
  };
}

function parseNumbers(body: unknown): WhatsappNumber[] {
  const list = (body as { numbers?: unknown } | null)?.numbers;
  if (!Array.isArray(list)) return [];
  return list.flatMap((entry: unknown): WhatsappNumber[] => {
    const n = entry as { id?: unknown; name?: unknown; default?: unknown; ready?: unknown; limits?: { peopleRemaining?: unknown; resetAt?: unknown } } | null;
    if (typeof n?.id !== "string" || n.id === "") return [];
    return [
      {
        id: n.id,
        name: typeof n.name === "string" && n.name !== "" ? n.name : n.id,
        isDefault: n.default === true,
        ready: n.ready === true,
        peopleRemaining: typeof n.limits?.peopleRemaining === "number" ? n.limits.peopleRemaining : 0,
        resetAt: typeof n.limits?.resetAt === "string" ? n.limits.resetAt : null,
      },
    ];
  });
}

/**
 * The number a send was asked to go out from must be one the service offers right now. When its list
 * can't be read nothing is sent: never guess a number.
 */
export async function assertNumberOffered(sender: WhatsappSender, from: string | undefined): Promise<void> {
  if (from === undefined) return;
  const numbers = await sender.numbers();
  if (!numbers) {
    throw new HttpProblem({
      status: 503,
      slug: "whatsapp-not-connected",
      title: "WhatsApp is not answering",
      detail: "The list of the club's WhatsApp numbers can't be read right now, and nothing was sent. Try again in a few minutes.",
      headers: { "Retry-After": "60" },
    });
  }
  if (!numbers.some((n) => n.id === from)) {
    throw validationFailed([{ path: "from", message: "Choose a number from the list" }]);
  }
}

let current: WhatsappSender | null | undefined;

/** Null when WHATSAPP_API_KEY is not set. */
export function getWhatsappSender(): WhatsappSender | null {
  if (current === undefined) {
    const config = getEnv().whatsapp;
    current = config ? whatixSender(config) : null;
  }
  return current;
}

/** Tests and the browser-test stack: replace the real service (null = not configured). */
export function setWhatsappSender(sender: WhatsappSender | null): void {
  current = sender;
}
