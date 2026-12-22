import { connect } from "node:net";
import { getEnv } from "../config/env";
import { logger } from "./logger";

/**
 * Virus scan of uploaded files by ClamAV (owner's decision, 22 Dec 2026), over clamd's own protocol.
 * CLAMAV_URL is required in production. Without it (development, tests) nothing is scanned.
 */
export type ScanResult = { clean: true } | { clean: false; signature: string };
export type Scanner = (file: Buffer) => Promise<ScanResult>;

/** A 10 MB file takes 2 to 3 seconds. Shorter than the portal's own 30-second limit. */
const TIMEOUT_MS = 20_000;
const CHUNK = 64 * 1024;
/** clamd answers with one short line. */
const MAX_REPLY = 4096;

/** Scans with the clamd at `url` (tcp://host:port). Rejects when it can't say whether the file is clean. */
export function clamdScanner(url: string, timeoutMs = TIMEOUT_MS): Scanner {
  const { hostname, port } = new URL(url);
  return (file) =>
    new Promise((resolve, reject) => {
      const socket = connect({ host: hostname, port: Number(port) });
      const timer = setTimeout(() => finish(new Error("clamd did not answer in time")), timeoutMs);
      let reply = "";
      let done = false;
      function finish(outcome: Error | ScanResult): void {
        if (done) return;
        done = true;
        clearTimeout(timer);
        socket.destroy();
        if (outcome instanceof Error) reject(outcome);
        else resolve(outcome);
      }
      socket.on("connect", () => {
        // INSTREAM: chunks, each after its length; a length of 0 ends the file.
        socket.write("zINSTREAM\0");
        for (let at = 0; at < file.length; at += CHUNK) {
          const chunk = file.subarray(at, at + CHUNK);
          const size = Buffer.alloc(4);
          size.writeUInt32BE(chunk.length);
          socket.write(size);
          socket.write(chunk);
        }
        socket.write(Buffer.alloc(4));
      });
      socket.on("data", (data) => {
        reply += data.toString("latin1");
        if (reply.length > MAX_REPLY) return finish(new Error("clamd sent an unexpected answer"));
        const end = reply.indexOf("\0");
        if (end >= 0) finish(parseReply(reply.slice(0, end)));
      });
      socket.on("error", finish);
      socket.on("close", () => finish(new Error("clamd closed the connection without an answer")));
    });
}

/** Only an exact "OK" is clean. */
function parseReply(reply: string): Error | ScanResult {
  if (reply === "stream: OK") return { clean: true };
  const found = /^stream: (.+) FOUND$/.exec(reply)?.[1];
  return found ? { clean: false, signature: found } : new Error(`clamd: ${reply.slice(0, 200)}`);
}

let current: Scanner | undefined;

/** For tests; undefined returns to the configured one. */
export function setScanner(scanner: Scanner | undefined): void {
  current = scanner;
}

export async function scanFile(file: Buffer): Promise<ScanResult> {
  if (!current) {
    const url = getEnv().clamavUrl;
    if (!url) logger.warn("CLAMAV_URL is not set: uploaded PDFs are not scanned for viruses");
    current = url ? clamdScanner(url) : async () => ({ clean: true });
  }
  return current(file);
}
