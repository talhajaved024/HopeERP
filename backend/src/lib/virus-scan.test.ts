import { createServer, type Server, type Socket } from "node:net";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import { clamdScanner } from "./virus-scan";

/** A stand-in for clamd: collects one INSTREAM upload, then does `answer`. */
let server: Server | undefined;
async function clamd(answer: (socket: Socket, file: Buffer) => void): Promise<string> {
  server = createServer((socket) => {
    let data = Buffer.alloc(0);
    let answered = false;
    socket.on("error", () => undefined);
    socket.on("data", (more) => {
      data = Buffer.concat([data, more]);
      const command = "zINSTREAM\0";
      if (answered || data.length < command.length) return;
      expect(data.subarray(0, command.length).toString()).toBe(command);
      const chunks: Buffer[] = [];
      for (let at = command.length; at + 4 <= data.length; ) {
        const size = data.readUInt32BE(at);
        if (size === 0) {
          answered = true;
          return answer(socket, Buffer.concat(chunks));
        }
        chunks.push(data.subarray(at + 4, at + 4 + size));
        at += 4 + size;
      }
    });
  });
  await new Promise<void>((resolve) => server?.listen(0, "127.0.0.1", resolve));
  return `tcp://127.0.0.1:${(server.address() as AddressInfo).port}`;
}
afterEach(() => server?.close());

const file = Buffer.alloc(200_000, "hope");

describe("clamdScanner", () => {
  it("sends the whole file and reads a clean answer, also when it comes in pieces", async () => {
    let received: Buffer = Buffer.alloc(0);
    const scan = clamdScanner(
      await clamd((socket, body) => {
        received = body;
        socket.write("stream: ");
        setTimeout(() => socket.end("OK\0"), 20);
      }),
    );
    expect(await scan(file)).toEqual({ clean: true });
    expect(received.equals(file)).toBe(true);
  });

  it("names what was found", async () => {
    const scan = clamdScanner(await clamd((socket) => socket.end("stream: Win.Test.EICAR_HDB-1 FOUND\0")));
    expect(await scan(file)).toEqual({ clean: false, signature: "Win.Test.EICAR_HDB-1" });
  });

  it.each([
    ["an error", "INSTREAM size limit exceeded. ERROR\0"],
    ["an unknown answer", "stream: OK, probably\0"],
    ["an answer without its end", "stream: OK"],
    ["no answer", ""],
    ["an endless answer", "x".repeat(5000)],
  ])("never takes %s for clean", async (_name, answer) => {
    const scan = clamdScanner(await clamd((socket) => socket.end(answer)));
    await expect(scan(file)).rejects.toThrow();
  });

  it("gives up when clamd is silent or not there", async () => {
    const url = await clamd(() => undefined);
    await expect(clamdScanner(url, 100)(file)).rejects.toThrow("in time");
    await new Promise((resolve) => server?.close(resolve));
    await expect(clamdScanner(url)(file)).rejects.toThrow();
  });
});
