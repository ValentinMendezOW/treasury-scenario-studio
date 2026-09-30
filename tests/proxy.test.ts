import { afterEach, describe, expect, it } from "vitest";
import { NextRequest } from "next/server";

import { proxy } from "@/proxy";

const originalPassword = process.env.DEMO_ACCESS_PASSWORD;

afterEach(() => {
  if (originalPassword === undefined) delete process.env.DEMO_ACCESS_PASSWORD;
  else process.env.DEMO_ACCESS_PASSWORD = originalPassword;
});

describe("hosted demo access gate", () => {
  it("stays disabled for local development unless a password is configured", () => {
    delete process.env.DEMO_ACCESS_PASSWORD;
    expect(proxy(new NextRequest("https://demo.example.com/"))).toMatchObject({ status: 200 });
  });

  it("challenges missing credentials without exposing the password", async () => {
    process.env.DEMO_ACCESS_PASSWORD = "share-secret";
    const response = proxy(new NextRequest("https://demo.example.com/"));

    expect(response.status).toBe(401);
    expect(response.headers.get("www-authenticate")).toContain("Treasury Scenario Studio");
    await expect(response.text()).resolves.not.toContain("share-secret");
  });

  it("accepts the shared demo credentials", () => {
    process.env.DEMO_ACCESS_PASSWORD = "share-secret";
    const authorization = `Basic ${Buffer.from("demo:share-secret").toString("base64")}`;
    const response = proxy(new NextRequest("https://demo.example.com/", {
      headers: { authorization },
    }));

    expect(response.status).toBe(200);
  });
});
