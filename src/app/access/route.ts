import { type NextRequest, NextResponse } from "next/server";

import {
  createDemoSession,
  DEMO_ACCESS_COOKIE,
  DEMO_ACCESS_MAX_AGE_SECONDS,
  demoAccessToken,
  safeEqual,
} from "@/lib/demo-access";

const headers = {
  "Cache-Control": "no-store",
  "Content-Security-Policy": "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'",
  "Content-Type": "text/html; charset=utf-8",
  "Referrer-Policy": "same-origin",
  "X-Content-Type-Options": "nosniff",
  "X-Frame-Options": "DENY",
  "X-Robots-Tag": "noindex, nofollow, noarchive",
};

function safeNext(value: string | null) {
  const next = typeof value === "string" ? value : "/";
  return next.startsWith("/") && !next.startsWith("//") ? next : "/";
}

function sameOrigin(request: NextRequest) {
  const first = (value: string | null) => value?.split(",", 1)[0]?.trim() || null;
  const origin = request.headers.get("origin");
  const host = first(request.headers.get("x-forwarded-host")) ?? request.headers.get("host") ?? request.nextUrl.host;
  const protocol = first(request.headers.get("x-forwarded-proto")) ?? request.nextUrl.protocol.replace(":", "");
  if (!origin || !host) return false;
  try {
    return new URL(origin).origin === new URL(`${protocol}://${host}`).origin;
  } catch {
    return false;
  }
}

function escapeHtml(value: string) {
  return value.replaceAll("&", "&amp;").replaceAll('"', "&quot;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
}

function accessPage(next: string, failed: boolean) {
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="robots" content="noindex,nofollow,noarchive">
  <title>Access · Treasury Scenario Studio</title>
  <link rel="icon" href="/favicon.ico">
  <style>
    :root{color-scheme:light;--navy:#0a347a;--deep:#082657;--cyan:#159fd3;--ink:#17212b;--muted:#607181;--line:#d5dfe7;--canvas:#f3f6f8}
    *{box-sizing:border-box}body{margin:0;min-height:100vh;display:grid;place-items:center;padding:24px;background:var(--canvas);color:var(--ink);font:14px/1.5 Aptos,Inter,ui-sans-serif,system-ui,-apple-system,"Segoe UI",sans-serif}
    main{width:min(920px,100%);min-height:560px;display:grid;grid-template-columns:1.05fr .95fr;overflow:hidden;background:white;border:1px solid var(--line);border-radius:14px;box-shadow:0 24px 64px rgba(8,38,87,.14)}
    .story{position:relative;padding:54px;background:linear-gradient(145deg,var(--deep),var(--navy));color:white;display:flex;flex-direction:column;justify-content:space-between}
    .story:after{content:"";position:absolute;right:-70px;bottom:-70px;width:260px;height:260px;border:1px solid rgba(255,255,255,.13);border-radius:50%;box-shadow:0 0 0 48px rgba(255,255,255,.035),0 0 0 96px rgba(255,255,255,.025)}
    .brand{position:relative;z-index:1;display:flex;align-items:center;gap:14px}.brand img{width:44px;height:44px;padding:8px;border:1px solid rgba(255,255,255,.24);border-radius:9px;background:rgba(255,255,255,.08)}
    .brand strong{display:block;font-size:13px;letter-spacing:.09em}.brand span{display:block;margin-top:3px;color:#afd0e9;font-size:11px}
    .story-copy{position:relative;z-index:1}.eyebrow{margin:0 0 14px;color:#77d4f1;font-size:11px;font-weight:800;letter-spacing:.14em;text-transform:uppercase}.story h1{max-width:390px;margin:0;font:700 38px/1.08 Georgia,serif;letter-spacing:-.025em}.story p{max-width:390px;margin:20px 0 0;color:#d3e3ef;font-size:14px}.chain{position:relative;z-index:1;color:#b9d2e5;font-size:11px;font-weight:700;letter-spacing:.08em;text-transform:uppercase}
    .entry{padding:58px 54px;display:flex;flex-direction:column;justify-content:center}.entry .kicker{margin:0 0 10px;color:#087eac;font-size:11px;font-weight:800;letter-spacing:.14em;text-transform:uppercase}.entry h2{margin:0;color:var(--deep);font-size:28px;letter-spacing:-.02em}.entry .intro{margin:12px 0 28px;color:var(--muted)}
    label{display:block;margin-bottom:7px;color:#344958;font-size:12px;font-weight:750}input{width:100%;height:48px;padding:0 13px;border:1px solid #bccbd6;border-radius:8px;color:var(--ink);font:inherit}input:focus{outline:3px solid rgba(21,159,211,.18);border-color:var(--cyan)}button{width:100%;height:48px;margin-top:14px;border:0;border-radius:8px;background:var(--navy);color:white;font:750 13px/1 inherit;cursor:pointer;box-shadow:0 7px 18px rgba(10,52,122,.18)}button:hover{background:#0c428f}.error{margin:0 0 16px;padding:11px 12px;border-left:3px solid #b64e72;border-radius:0 7px 7px 0;background:#fff3f6;color:#81354f;font-size:12px}.note{margin:20px 0 0;color:#70808d;font-size:11px}.trust{display:flex;gap:8px;align-items:center;margin-top:30px;padding-top:22px;border-top:1px solid #e3e9ee;color:#667785;font-size:10px}.dot{width:7px;height:7px;border-radius:50%;background:#36a981;box-shadow:0 0 0 4px #e8f6f1}
    @media(max-width:720px){body{padding:0;background:white}main{min-height:100vh;grid-template-columns:1fr;border:0;border-radius:0}.story{min-height:245px;padding:30px}.story h1{font-size:29px}.story p,.chain{display:none}.entry{padding:38px 30px}}
  </style>
</head>
<body>
  <main>
    <section class="story" aria-label="Product introduction">
      <div class="brand"><img src="/icon.svg" alt=""><div><strong>TREASURY SCENARIO STUDIO</strong><span>Judgment → outcomes</span></div></div>
      <div class="story-copy"><p class="eyebrow">Balance-sheet intelligence</p><h1>From judgment to a number you can defend.</h1><p>Capture expert knowledge, govern assumptions, translate scenarios, and explain deterministic NII outcomes.</p></div>
      <div class="chain">Capture · Structure · Scenario · Calculate · Validate</div>
    </section>
    <section class="entry">
      <p class="kicker">Private client demonstration</p>
      <h2>Enter the studio</h2>
      <p class="intro">Use the shared access password provided with your demonstration link.</p>
      ${failed ? '<p class="error" role="alert">That password was not recognized. Please try again.</p>' : ""}
      <form method="post" action="/access">
        <input type="hidden" name="next" value="${escapeHtml(next)}">
        <label for="password">Access password</label>
        <input id="password" name="password" type="password" autocomplete="current-password" required autofocus>
        <button type="submit">Enter Treasury Scenario Studio</button>
      </form>
      <p class="note">Synthetic demonstration data · Not a regulatory model or forecast</p>
      <div class="trust"><span class="dot" aria-hidden="true"></span>Protected demonstration environment</div>
    </section>
  </main>
</body>
</html>`;
}

export async function GET(request: NextRequest) {
  if (!process.env.DEMO_ACCESS_PASSWORD?.trim()) return NextResponse.redirect(new URL("/", request.url));
  const next = safeNext(request.nextUrl.searchParams.get("next"));
  return new NextResponse(accessPage(next, request.nextUrl.searchParams.has("error")), { headers });
}

export async function POST(request: NextRequest) {
  if (!sameOrigin(request)) return NextResponse.json({ error: "Cross-origin login is not allowed." }, { status: 403 });
  const requestOrigin = request.headers.get("origin")!;
  if (!request.headers.get("content-type")?.toLowerCase().startsWith("application/x-www-form-urlencoded")) {
    return NextResponse.json({ error: "Unsupported login content type." }, { status: 415 });
  }
  const declaredLength = Number(request.headers.get("content-length") ?? 0);
  if (Number.isFinite(declaredLength) && declaredLength > 4_096) {
    return NextResponse.json({ error: "Login request is too large." }, { status: 413 });
  }
  const password = process.env.DEMO_ACCESS_PASSWORD?.trim();
  const body = await request.text();
  if (new TextEncoder().encode(body).byteLength > 4_096) {
    return NextResponse.json({ error: "Login request is too large." }, { status: 413 });
  }
  const form = new URLSearchParams(body);
  const next = safeNext(form.get("next"));
  if (!password) return NextResponse.redirect(new URL(next, requestOrigin), 303);

  const supplied = form.get("password") ?? "";
  const [expectedToken, suppliedToken] = await Promise.all([
    demoAccessToken(password),
    demoAccessToken(supplied),
  ]);
  if (!safeEqual(suppliedToken, expectedToken)) {
    const retry = new URL("/access", requestOrigin);
    retry.searchParams.set("error", "1");
    retry.searchParams.set("next", next);
    return NextResponse.redirect(retry, 303);
  }

  const response = NextResponse.redirect(new URL(next, requestOrigin), 303);
  response.cookies.set(DEMO_ACCESS_COOKIE, await createDemoSession(password), {
    httpOnly: true,
    maxAge: DEMO_ACCESS_MAX_AGE_SECONDS,
    path: "/",
    sameSite: "lax",
    secure: new URL(requestOrigin).protocol === "https:",
  });
  return response;
}
