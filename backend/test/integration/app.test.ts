/** Build plan M1.1 — app skeleton: env validation, health, 404 and 500 problem responses. */
import { spawnSync } from "node:child_process";
import path from "node:path";
import express from "express";
import request from "supertest";
import { describe, expect, it } from "vitest";
import { EnvError, loadEnv } from "../../src/config/env";
import { errorHandler } from "../../src/middleware/error";
import { requestContext } from "../../src/middleware/request-context";
import { displayNameOf } from "../../src/lib/mailer";
import { app, Client, problem, slug } from "../helpers";

describe("environment validation", () => {
  it("lists every invalid setting", () => {
    try {
      loadEnv({ NODE_ENV: "development", COOKIE_SECRET: "too-short" });
      expect.unreachable("loadEnv should have thrown");
    } catch (err) {
      expect(err).toBeInstanceOf(EnvError);
      const issues = (err as EnvError).issues.join("\n");
      expect(issues).toContain("DATABASE_URL");
      expect(issues).toContain("COOKIE_SECRET");
      expect(issues).toContain("JWT_PRIVATE_KEY");
    }
  });

  it("Gmail as the sender: both settings or neither; app-password spaces ignored; wins over SMTP_URL", () => {
    expect(() => loadEnv({ ...process.env, GMAIL_USER: "club@gmail.com" })).toThrow(/GMAIL_USER, GMAIL_APP_PASSWORD/);
    const env = loadEnv({ ...process.env, GMAIL_USER: "club@gmail.com", GMAIL_APP_PASSWORD: "abcd efgh ijkl mnop", SMTP_URL: "smtp://localhost:1025" });
    expect(env.gmail).toEqual({ user: "club@gmail.com", appPassword: "abcdefghijklmnop" });
    expect(loadEnv({ ...process.env, GMAIL_USER: "", GMAIL_APP_PASSWORD: "" }).gmail).toBeUndefined();
    expect(displayNameOf("HOPE Club <no-reply@hopeclub.local>")).toBe("HOPE Club");
    expect(displayNameOf("\"HOPE Club, Lahore\" <x@y.z>")).toBe("HOPE Club, Lahore");
    expect(displayNameOf("no-reply@hopeclub.local")).toBeUndefined();
  });

  it("requires Valkey in production", () => {
    expect(() => loadEnv({ ...process.env, NODE_ENV: "production" })).toThrow(/VALKEY_URL/);
  });

  it("the server process exits non-zero on invalid configuration", () => {
    const result = spawnSync(process.execPath, ["--import", "tsx", "src/server.ts"], {
      cwd: path.resolve(import.meta.dirname, "../.."),
      env: {
        PATH: process.env.PATH,
        SystemRoot: process.env.SystemRoot,
        NODE_ENV: "development",
      },
      encoding: "utf8",
      timeout: 60_000,
    });
    expect(result.status).toBe(1);
    expect(result.stderr).toContain("Invalid environment configuration");
  }, 70_000);
});

describe("app skeleton", () => {
  it("GET /healthz reports ok without a session", async () => {
    const res = await request(app).get("/healthz");
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ status: "ok" });
  });

  it("sends security headers and hides the framework", async () => {
    const res = await request(app).get("/healthz");
    expect(res.headers["x-powered-by"]).toBeUndefined();
    expect(res.headers["content-security-policy"]).toBe(
      "default-src 'none';frame-ancestors 'none'",
    );
    expect(res.headers["strict-transport-security"]).toContain("max-age=");
    expect(res.headers["x-content-type-options"]).toBe("nosniff");
  });

  it("unknown route → 404 problem JSON with a request id", async () => {
    const res = await request(app).get("/v1/nope").set("x-request-id", "test-request-0001");
    expect(res.status).toBe(404);
    const body = problem(res);
    expect(body).toMatchObject({
      type: "https://api.hopeclub.org/problems/not-found",
      title: "Not found",
      status: 404,
      instance: "/v1/nope",
      requestId: "test-request-0001",
    });
    expect(res.headers["x-request-id"]).toBe("test-request-0001");
  });

  it("malformed JSON → 400 problem", async () => {
    const res = await request(app)
      .post("/v1/auth/login")
      .set("Origin", "http://localhost:3200")
      .set("Content-Type", "application/json")
      .send('{"email": ');
    expect(res.status).toBe(400);
    expect(slug(res)).toBe("bad-request");
  });

  it("a thrown error → 500 with no message or stack leaked", async () => {
    const boom = express();
    boom.use(requestContext);
    boom.get("/boom", () => {
      throw new Error("secret internal detail: password=hunter2");
    });
    boom.use(errorHandler);

    const res = await request(boom).get("/boom");
    expect(res.status).toBe(500);
    expect(slug(res)).toBe("internal");
    expect(res.text).not.toContain("secret internal detail");
    expect(res.text).not.toContain("hunter2");
    expect(res.text).not.toMatch(/\bat .+\(.+:\d+:\d+\)/);
    expect(problem(res).detail).toBeUndefined();
  });

  it("only allow-listed origins get CORS credentials", async () => {
    const allowed = await request(app).get("/healthz").set("Origin", "http://localhost:3200");
    expect(allowed.headers["access-control-allow-origin"]).toBe("http://localhost:3200");
    expect(allowed.headers["access-control-allow-credentials"]).toBe("true");

    const other = await request(app).get("/healthz").set("Origin", "https://evil.example");
    expect(other.headers["access-control-allow-origin"]).toBeUndefined();
  });
});

describe("CSRF", () => {
  it("rejects writes from an origin outside the allow-list", async () => {
    const client = new Client();
    client.origin = "https://evil.example";
    const res = await client.post("/v1/auth/login", { email: "a@example.org", password: "x" });
    expect(res.status).toBe(403);
    expect(slug(res)).toBe("forbidden");
  });

  it("rejects writes with no Origin header", async () => {
    const client = new Client();
    client.origin = undefined;
    const res = await client.post("/v1/auth/login", { email: "a@example.org", password: "x" });
    expect(res.status).toBe(403);
  });
});
