import { type NextRequest, NextResponse } from "next/server";

const unauthorized = () => new NextResponse("Authentication required.", {
  status: 401,
  headers: {
    "Cache-Control": "no-store",
    "WWW-Authenticate": 'Basic realm="Treasury Scenario Studio", charset="UTF-8"',
  },
});

export function proxy(request: NextRequest) {
  const password = process.env.DEMO_ACCESS_PASSWORD?.trim();
  if (!password) return NextResponse.next();

  const authorization = request.headers.get("authorization");
  if (!authorization?.startsWith("Basic ")) return unauthorized();

  try {
    const credentials = atob(authorization.slice(6));
    const separator = credentials.indexOf(":");
    if (separator !== -1 && credentials.slice(0, separator) === "demo" && credentials.slice(separator + 1) === password) {
      return NextResponse.next();
    }
  } catch {
    // A malformed Authorization header is handled like any other failed login.
  }

  return unauthorized();
}

export const config = {
  matcher: ["/((?!api/health|_next/static|_next/image|favicon.ico|apple-icon.png|icon.svg).*)"],
};
