// Holds the administrators' live notification streams open during a load test (two "tabs" per
// administrator) and reports what they received. Usage:
//   node load/streams.mjs <seconds> [baseUrl]
// Writes load/.streams-result.json and prints a one-line summary.
import http from "node:http";
import { readFileSync, writeFileSync } from "node:fs";

const seconds = Number(process.argv[2] ?? 300);
const base = new URL(process.argv[3] ?? "http://localhost:8190");
const sessions = JSON.parse(readFileSync(new URL("./.sessions.json", import.meta.url), "utf8"));
const admins = sessions.filter((s) => s.role === "admin");
const TABS = 2;

const streams = [];
function open(session, tab) {
  const stat = { tab, opened: 0, refused: 0, errors: 0, events: 0, ids: new Set() };
  streams.push(stat);
  const connect = () => {
    const req = http.get(
      { host: base.hostname, port: base.port, path: "/v1/notifications/stream", headers: { cookie: `__Host-hope_at=${session.accessToken}`, origin: "http://localhost:3190" } },
      (res) => {
        if (res.statusCode !== 200) {
          stat.refused += 1;
          res.resume();
          return;
        }
        stat.opened += 1;
        res.setEncoding("utf8");
        res.on("data", (chunk) => {
          for (const m of chunk.matchAll(/^id: (\d+)$/gm)) {
            stat.events += 1;
            stat.ids.add(m[1]);
          }
        });
        // The API ends a stream when its token expires; a browser would reconnect.
        res.on("end", () => setTimeout(connect, 1000));
      },
    );
    req.on("error", () => {
      stat.errors += 1;
      setTimeout(connect, 2000);
    });
  };
  connect();
}

for (const session of admins) for (let tab = 0; tab < TABS; tab++) open(session, tab);

setTimeout(() => {
  const counts = streams.map((s) => s.ids.size);
  const result = {
    streams: streams.length,
    opened: streams.reduce((n, s) => n + s.opened, 0),
    refused: streams.reduce((n, s) => n + s.refused, 0),
    errors: streams.reduce((n, s) => n + s.errors, 0),
    eventsPerStream: { min: Math.min(...counts), max: Math.max(...counts) },
  };
  writeFileSync(new URL("./.streams-result.json", import.meta.url), JSON.stringify(result, null, 2));
  console.log(`streams: ${JSON.stringify(result)}`);
  process.exit(0);
}, seconds * 1000);
