import { getEnv } from "../config/env";
import { logger } from "./logger";
import { HttpProblem } from "./problem";

/**
 * WhatsApp sending through the club's "Whatix" service (owner's request, 16 Dec 2026).
 * Whatix sends from one fixed WhatsApp number; its API is documented in the Whatix project
 * (backend/EXTERNAL_API.md). Rules that matter here:
 *  - server to server only: the key never reaches a browser, and Node's fetch sends no Origin;
 *  - every send carries an Idempotency-Key: asked again with the same key, Whatix answers with the
 *    first result and never sends twice;
 *  - Whatix limits how many different people the number may message per day (WhatsApp bans
 *    numbers that message many strangers), so a 429 is normal and is shown to staff as such.
 * Tests and the browser-test stack replace the sender with setWhatsappSender, so they never reach
 * the real service.
 */

export interface WhatsappDocument {
  /** International digits without "+": 923001234567. */
  to: string;
  /** The caption under the PDF; may be empty. */
  caption: string;
  pdf: Buffer;
  fileName: string;
  /** 8–100 characters of letters, digits, "_-.:". */
  idempotencyKey: string;
}

export interface WhatsappSendResult {
  /** Whatix's id of the message. */
  id: string;
  status: "sent" | "partial";
  /** Whatix answered with the result of an earlier request with the same key. */
  replayed: boolean;
}

export interface WhatsappServiceStatus {
  ready: boolean;
  peopleRemaining: number;
  resetAt: string;
}

export interface WhatsappSender {
  /** Throws an HttpProblem (slug whatsapp-*) when nothing was sent or the outcome is unknown. */
  sendDocument(message: WhatsappDocument): Promise<WhatsappSendResult>;
  /** Null when the service did not answer. Never throws. */
  status(): Promise<WhatsappServiceStatus | null>;
}

/** Under the portal's 30-second proxy timeout, so the answer always reaches the browser. */
const SEND_TIMEOUT_MS = 25_000;
const STATUS_TIMEOUT_MS = 5_000;
const STATUS_CACHE_MS = 30_000;

const retryAfterOf = (headers: Headers, fallback: number) => {
  const seconds = Number(headers.get("retry-after"));
  return String(Number.isFinite(seconds) && seconds > 0 ? Math.ceil(seconds) : fallback);
};

export const whatsappNotConfigured = () =>
  new HttpProblem({
    status: 503,
    slug: "whatsapp-not-configured",
    title: "WhatsApp sending is not set up",
    detail: "Receipts can't be sent on WhatsApp yet. Ask an administrator to set up the WhatsApp service.",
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
        title: "The receipt was not sent",
        detail: "WhatsApp did not accept the message, and nothing was sent. You can try again.",
      });
    }
    return new HttpProblem({
      status: 502,
      slug: "whatsapp-unconfirmed",
      title: "Not sure the receipt arrived",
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
      detail: "This receipt is still being sent. Wait a moment and try again.",
      headers: { "Retry-After": retryAfterOf(headers, 5) },
    });
  }
  if (status === 422) {
    // The same Idempotency-Key with a different message: an earlier attempt of this send (with
    // another caption) reached the service, and may have been delivered.
    return new HttpProblem({
      status: 502,
      slug: "whatsapp-unconfirmed",
      title: "Not sure the receipt arrived",
      detail: "An earlier attempt to send this receipt may have been delivered. Check with the donor before sending it again.",
    });
  }
  if (status === 429) {
    return new HttpProblem({
      status: 429,
      slug: "whatsapp-limit",
      title: "WhatsApp sending limit reached",
      detail: "The club's WhatsApp number has reached its sending limit for now. Try again later.",
      headers: { "Retry-After": retryAfterOf(headers, 60) },
    });
  }
  if (status === 503) {
    return new HttpProblem({
      status: 503,
      slug: "whatsapp-not-connected",
      title: "WhatsApp is not connected",
      detail: "The club's WhatsApp number is offline or busy. Try again in a few minutes.",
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
    title: "The receipt was not sent",
    detail: "The WhatsApp service gave an unexpected answer, and nothing was sent. Try again, or tell an administrator if it keeps happening.",
  });
}

const timedOut = () =>
  new HttpProblem({
    status: 504,
    slug: "whatsapp-timeout",
    title: "No answer from WhatsApp",
    detail: "The WhatsApp service did not answer in time. Trying again is safe: the receipt is never sent twice.",
  });

export function whatixSender(config: { apiUrl: string; apiKey: string }, fetchImpl: typeof fetch = fetch): WhatsappSender {
  const authorization = `Bearer ${config.apiKey}`;
  let cachedStatus: { at: number; value: WhatsappServiceStatus | null } | undefined;

  return {
    async sendDocument(message) {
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
            to: message.to,
            ...(message.caption ? { text: message.caption } : {}),
            attachments: [
              { type: "document", mimetype: "application/pdf", filename: message.fileName, data: message.pdf.toString("base64") },
            ],
          }),
          signal: AbortSignal.timeout(SEND_TIMEOUT_MS),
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

    async status() {
      if (cachedStatus && Date.now() - cachedStatus.at < STATUS_CACHE_MS) return cachedStatus.value;
      let value: WhatsappServiceStatus | null = null;
      try {
        const response = await fetchImpl(`${config.apiUrl}/status`, {
          headers: { Authorization: authorization },
          signal: AbortSignal.timeout(STATUS_TIMEOUT_MS),
          redirect: "error",
        });
        if (response.ok) {
          const body = (await response.json()) as {
            ready?: unknown;
            limits?: { peopleRemaining?: unknown; resetAt?: unknown };
          };
          value = {
            ready: body.ready === true,
            peopleRemaining: typeof body.limits?.peopleRemaining === "number" ? body.limits.peopleRemaining : 0,
            resetAt: typeof body.limits?.resetAt === "string" ? body.limits.resetAt : "",
          };
        } else {
          logger.warn({ whatixStatus: response.status }, "Whatix status: not available");
        }
      } catch (err) {
        logger.warn({ err: err instanceof Error ? err.message : String(err) }, "Whatix status: no answer");
      }
      cachedStatus = { at: Date.now(), value };
      return value;
    },
  };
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
