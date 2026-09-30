import { type NextRequest, NextResponse } from "next/server";

import { DEMO_ACCESS_COOKIE, demoAccessToken, safeEqual, verifyDemoSession } from "@/lib/demo-access";

const unauthorized = () => NextResponse.json({ error: "Authentication required." }, {
  status: 401,
  headers: { "Cache-Control": "no-store" },
});

export async function proxy(request: NextRequest) {
  const password = process.env.DEMO_ACCESS_PASSWORD?.trim();
  if (!password) return NextResponse.next();

  const session = request.cookies.get(DEMO_ACCESS_COOKIE)?.value ?? "";
  if (await verifyDemoSession(session, password)) return NextResponse.next();

  const expectedToken = await demoAccessToken(password);
  const authorization = request.headers.get("authorization");
  if (authorization?.startsWith("Basic ")) {
    try {
      const credentials = atob(authorization.slice(6));
      const separator = credentials.indexOf(":");
      if (separator !== -1 && safeEqual(credentials.slice(0, separator), "demo")) {
        const suppliedToken = await demoAccessToken(credentials.slice(separator + 1));
        if (safeEqual(suppliedToken, expectedToken)) return NextResponse.next();
      }
    } catch {
      // A malformed Authorization header is handled like any other failed login.
    }
  }

  if (request.nextUrl.pathname.startsWith("/api/")) return unauthorized();

  const accessUrl = new URL("/access", request.url);
  accessUrl.searchParams.set("next", `${request.nextUrl.pathname}${request.nextUrl.search}`);
  return NextResponse.rewrite(accessUrl);
}

export const config = {
  matcher: ["/((?!access|api/health|_next/|favicon.ico|apple-icon.png|icon.svg|robots.txt).*)"],
};
