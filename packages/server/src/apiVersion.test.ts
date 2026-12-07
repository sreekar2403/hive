import { afterAll, beforeAll, describe, expect, it } from "vitest";
import express from "express";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { apiVersionShim } from "./apiVersion";

/**
 * The versioned API, exercised over real HTTP.
 *
 * The shim used to be written inline in server.ts, where it mounted at
 * `/api` — which strips the mount prefix, so `req.path` was `/v1/harnesses`
 * and the guard against re-versioning never matched. Every versioned request
 * was rewritten to `/api/v1/v1/…` and redirected again, forever.
 */

let server: Server;
let base = "";

beforeAll(async () => {
  const app = express();
  app.use("/api", apiVersionShim);
  app.get("/api/v1/harnesses", (_req, res) => res.json({ harnesses: [] }));

  server = app.listen(0);
  await new Promise<void>((resolve) =>
    server.once("listening", () => resolve()),
  );
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

describe("apiVersionShim", () => {
  it("redirects a legacy /api call to /api/v1 exactly once", async () => {
    const res = await fetch(`${base}/api/harnesses`, { redirect: "manual" });
    expect(res.status).toBe(308);
    expect(res.headers.get("location")).toBe("/api/v1/harnesses");
  });

  it("keeps the query string when redirecting", async () => {
    const res = await fetch(`${base}/api/schedules?projectId=abc`, {
      redirect: "manual",
    });
    expect(res.status).toBe(308);
    expect(res.headers.get("location")).toBe(
      "/api/v1/schedules?projectId=abc",
    );
  });

  it("serves a versioned call without redirecting it", async () => {
    const res = await fetch(`${base}/api/v1/harnesses`, {
      redirect: "manual",
    });
    expect(res.status).toBe(200);
    await expect(res.json()).resolves.toEqual({ harnesses: [] });
  });

  it("does not loop when a redirect is followed", async () => {
    const res = await fetch(`${base}/api/harnesses`);
    expect(res.status).toBe(200);
    await expect(res.json()).resolves.toEqual({ harnesses: [] });
  });
});
