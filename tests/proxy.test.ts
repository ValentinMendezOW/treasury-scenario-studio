import { afterEach, describe, expect, it } from "vitest";
import { NextRequest } from "next/server";

import { GET as getAccess, POST as postAccess } from "@/app/access/route";
import { createDemoSession, DEMO_ACCESS_COOKIE } from "@/lib/demo-access";
import { proxy } from "@/proxy";

const originalPassword = process.env.DEMO_ACCESS_PASSWORD;

afterEach(() => {
  if (originalPassword === undefined) delete process.env.DEMO_ACCESS_PASSWORD;
  else process.env.DEMO_ACCESS_PASSWORD = originalPassword;
});

describe("hosted demo access gate", () => {
  it("stays disabled for local development unless a password is configured", async () => {
    delete process.env.DEMO_ACCESS_PASSWORD;
    await expect(proxy(new NextRequest("https://demo.example.com/"))).resolves.toMatchObject({ status: 200 });
  });

  it("redirects browser traffic to the branded access page and keeps APIs machine-readable", async () => {
    process.env.DEMO_ACCESS_PASSWORD = "share-secret";
    const pageResponse = await proxy(new NextRequest("https://demo.example.com/outcomes?view=central"));
    const apiResponse = await proxy(new NextRequest("https://demo.example.com/api/state"));

    expect(pageResponse.status).toBe(200);
    expect(pageResponse.headers.get("x-middleware-rewrite")).toBe("https://demo.example.com/access?next=%2Foutcomes%3Fview%3Dcentral");
    expect(apiResponse.status).toBe(401);
    await expect(apiResponse.text()).resolves.not.toContain("share-secret");
  });

  it("accepts the shared Basic credentials and signed access cookie", async () => {
    process.env.DEMO_ACCESS_PASSWORD = "share-secret";
    const authorization = `Basic ${Buffer.from("demo:share-secret").toString("base64")}`;
    const basicResponse = await proxy(new NextRequest("https://demo.example.com/", {
      headers: { authorization },
    }));
    const cookie = `${DEMO_ACCESS_COOKIE}=${await createDemoSession("share-secret")}`;
    const cookieResponse = await proxy(new NextRequest("https://demo.example.com/", {
      headers: { cookie },
    }));

    expect(basicResponse.status).toBe(200);
    expect(cookieResponse.status).toBe(200);
  });

  it("renders the access form and creates a secure session only for the right password", async () => {
    process.env.DEMO_ACCESS_PASSWORD = "share-secret";
    const page = await getAccess(new NextRequest("https://demo.example.com/access?next=%2Foutcomes"));
    const wrong = await postAccess(new NextRequest("https://demo.example.com/access", {
      method: "POST",
      body: new URLSearchParams({ password: "wrong", next: "/outcomes" }),
      headers: { origin: "https://demo.example.com" },
    }));
    const correct = await postAccess(new NextRequest("https://demo.example.com/access", {
      method: "POST",
      body: new URLSearchParams({ password: "share-secret", next: "/outcomes" }),
      headers: { origin: "https://demo.example.com" },
    }));

    expect(page.status).toBe(200);
    await expect(page.text()).resolves.toContain("Enter Treasury Scenario Studio");
    expect(wrong.status).toBe(303);
    expect(wrong.headers.get("location")).toContain("error=1");
    expect(correct.status).toBe(303);
    expect(correct.headers.get("location")).toBe("https://demo.example.com/outcomes");
    expect(correct.headers.get("set-cookie")).toContain(`${DEMO_ACCESS_COOKIE}=`);
    expect(correct.headers.get("set-cookie")).toContain("HttpOnly");
  });

  it("rejects expired sessions and cross-origin login attempts", async () => {
    process.env.DEMO_ACCESS_PASSWORD = "share-secret";
    const expired = `${DEMO_ACCESS_COOKIE}=${await createDemoSession("share-secret", 0)}`;
    const expiredResponse = await proxy(new NextRequest("https://demo.example.com/", {
      headers: { cookie: expired },
    }));
    const crossOrigin = await postAccess(new NextRequest("https://demo.example.com/access", {
      method: "POST",
      body: new URLSearchParams({ password: "share-secret" }),
      headers: { origin: "https://attacker.example" },
    }));

    expect(expiredResponse.status).toBe(200);
    expect(crossOrigin.status).toBe(403);
  });
});
