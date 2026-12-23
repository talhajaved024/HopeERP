import { DONOR_HOME_URL } from "@/lib/donor-routes";
import { viewPrefix } from "@/lib/view-as";
import { NextResponse, type NextRequest } from "next/server";
import { COOKIE_ACCESS, COOKIE_DONOR_ACCESS, COOKIE_DONOR_REFRESH, COOKIE_REFRESH, COOKIE_VENDOR_ACCESS, COOKIE_VENDOR_REFRESH, DONATION_FORM_PATH } from "@hope/shared";
import { buildCsp, securityHeaders } from "@/lib/csp";
import { mapTileOrigin } from "@/lib/map-config";
import { loginUrl, nextOrDefault } from "@/lib/safe-next";
import { ensureRequestId, portalOrigin } from "@/lib/server/api-base";
import { refreshSession, type SessionArea } from "@/lib/server/refresh-session";
import { sessionCookies } from "@/lib/server/session-cookies";
import { mergeCookieHeader } from "@/lib/set-cookie";

// "/donor/…" are the donor portal's own public pages (register, confirm email, reset password).
const PUBLIC_PATHS = ["/login", "/mfa", "/reset-password", "/accept-invite", "/donor", DONATION_FORM_PATH];
/** Where a signed-in donor lives. It needs a donor session; a staff session does not count. */
const DONOR_LOGIN = "/login?as=donor";

function isDonorArea(pathname: string): boolean {
  return pathname === DONOR_HOME_URL || pathname.startsWith(`${DONOR_HOME_URL}/`);
}
const PATH_HEADER = "x-hope-path";

function isPublicPath(pathname: string): boolean {
  return PUBLIC_PATHS.some((p) => pathname === p || pathname.startsWith(`${p}/`));
}

/**
 * Browser-level speculative loads (link prefetch / prerender). Next's own router prefetches
 * never reach this function: the `missing` rule in `config.matcher` filters them out, because
 * Next strips its `next-router-*` headers before the proxy can read them.
 */
function isSpeculative(request: NextRequest): boolean {
  const h = request.headers;
  return h.get("purpose") === "prefetch" || h.get("sec-purpose")?.includes("prefetch") === true;
}

function withSecurityHeaders(response: NextResponse, csp: string, isDev: boolean): NextResponse {
  response.headers.set("Content-Security-Policy", csp);
  for (const [name, value] of Object.entries(securityHeaders(isDev))) response.headers.set(name, value);
  return response;
}

export async function proxy(request: NextRequest): Promise<NextResponse> {
  const isDev = process.env.NODE_ENV === "development";
  const { pathname, search } = request.nextUrl;

  const scope = viewPrefix(pathname);
  const nonce = Buffer.from(crypto.randomUUID()).toString("base64");
  const csp = buildCsp({
    nonce,
    isDev,
    // Local development defaults to the storage gateway from docker-compose.yml.
    storageHost: process.env.STORAGE_PUBLIC_HOST ?? (isDev ? "http://localhost:9000" : undefined),
    mapTileOrigin: mapTileOrigin(),
  });
  const requestId = ensureRequestId(request.headers.get("x-request-id"));

  // Headers seen by Server Components. Values are always overwritten here, so a client
  // cannot spoof the nonce or the path.
  const requestHeaders = new Headers(request.headers);
  requestHeaders.set("x-nonce", nonce);
  requestHeaders.set("Content-Security-Policy", csp);
  requestHeaders.set("x-request-id", requestId);
  requestHeaders.set(PATH_HEADER, `${pathname}${search}`);

  const toLogin = () => {
    const url = new URL(loginUrl(`${pathname}${search}`), request.nextUrl);
    return withSecurityHeaders(NextResponse.redirect(url), csp, isDev);
  };

  let rotatedCookies: string[] = [];

  const isRead = request.method === "GET" || request.method === "HEAD";
  const hasRefresh = request.cookies.has(COOKIE_REFRESH);
  const needsAccess = isRead && hasRefresh && !request.cookies.has(COOKIE_ACCESS);

  /**
   * Access cookie expired (15 min) but the session may still be alive: rotate ONCE.
   * Refresh tokens are single-use, so this never runs for speculative requests and is
   * single-flighted per token (see lib/server/refresh-session.ts).
   */
  const rotate = (area: SessionArea = "staff") =>
    refreshSession(
      {
        cookieHeader: sessionCookies(request.headers.get("cookie") ?? "", area),
        origin: portalOrigin(request.headers, request.nextUrl),
        requestId,
        userAgent: request.headers.get("user-agent"),
        forwardedFor: request.headers.get("x-forwarded-for"),
      },
      area,
    );

  // General entry points prefer a live staff session. An explicit donor login still
  // checks the account on the login page, so a revoked session cannot loop back to /my.
  const generalEntry = pathname === "/" || (pathname === "/login" && request.nextUrl.searchParams.get("as") !== "donor");
  const ensureDonorAccess = async () => {
    if (!isRead || isSpeculative(request) || !request.cookies.has(COOKIE_DONOR_REFRESH)) return false;
    if (!request.cookies.has(COOKIE_DONOR_ACCESS)) {
      const result = await rotate("donor");
      rotatedCookies.push(...result.setCookies);
      if (!result.ok) return false;
      requestHeaders.set("cookie", mergeCookieHeader(request.headers.get("cookie") ?? "", rotatedCookies));
    }
    return true;
  };

  const resumeDonor = async (): Promise<NextResponse | null> => {
    if (!(await ensureDonorAccess())) return null;
    const response = withSecurityHeaders(NextResponse.redirect(new URL(DONOR_HOME_URL, request.nextUrl)), csp, isDev);
    for (const cookie of rotatedCookies) response.headers.append("Set-Cookie", cookie);
    return response;
  };

  if (!hasRefresh && generalEntry) {
    const home = await resumeDonor();
    if (home) return home;
  }

  if (pathname === "/vendor" || pathname.startsWith("/vendor/")) {
    const login = pathname === "/vendor/login";
    const setup = pathname === "/vendor/setup";
    const toVendorLogin = () => withSecurityHeaders(NextResponse.redirect(new URL("/vendor/login", request.nextUrl)), csp, isDev);
    if (!request.cookies.has(COOKIE_VENDOR_REFRESH)) {
      if (!login && !setup) return toVendorLogin();
    } else if (!setup && isRead && !request.cookies.has(COOKIE_VENDOR_ACCESS)) {
      if (isSpeculative(request)) return new NextResponse(null, { status: 401, headers: { "Cache-Control": "no-store" } });
      const result = await rotate("vendor");
      if (!result.ok && !login) {
        const response = toVendorLogin();
        for (const cookie of result.setCookies) response.headers.append("Set-Cookie", cookie);
        return response;
      }
      rotatedCookies = result.setCookies;
      requestHeaders.set("cookie", mergeCookieHeader(request.headers.get("cookie") ?? "", rotatedCookies));
    }
    requestHeaders.set("cookie", sessionCookies(requestHeaders.get("cookie") ?? "", "vendor"));
  } else if (isDonorArea(pathname)) {
    // The donor portal: its own cookies, its own sign-in page. Same rotation rules as staff.
    const toDonorLogin = () => withSecurityHeaders(NextResponse.redirect(new URL(DONOR_LOGIN, request.nextUrl)), csp, isDev);
    if (!request.cookies.has(COOKIE_DONOR_REFRESH)) return toDonorLogin();
    if (isRead && !request.cookies.has(COOKIE_DONOR_ACCESS)) {
      if (isSpeculative(request)) {
        return new NextResponse(null, { status: 401, headers: { "Cache-Control": "no-store" } });
      }
      const result = await rotate("donor");
      if (!result.ok) {
        const response = toDonorLogin();
        for (const cookie of result.setCookies) response.headers.append("Set-Cookie", cookie);
        return response;
      }
      rotatedCookies = result.setCookies;
      requestHeaders.set("cookie", mergeCookieHeader(request.headers.get("cookie") ?? "", rotatedCookies));
    }
  } else if (!isPublicPath(pathname)) {
    if (pathname === "/view-as/ended") return withSecurityHeaders(NextResponse.next({ request: { headers: requestHeaders } }), csp, isDev);
    if (!hasRefresh && scope) return NextResponse.redirect(new URL("/view-as/ended", request.url));
    if (!hasRefresh) {
      const response = toLogin();
      for (const cookie of rotatedCookies) response.headers.append("Set-Cookie", cookie);
      return response;
    }

    if (needsAccess) {
      if (isSpeculative(request)) {
        return new NextResponse(null, { status: 401, headers: { "Cache-Control": "no-store" } });
      }
      const result = await rotate();
      if (!result.ok) {
        // Pass on the API's cookie deletions, so the browser drops a dead session instead of
        // presenting it again on every page (which would be reported as a stolen session).
        const response = scope ? NextResponse.redirect(new URL("/view-as/ended", request.url)) : toLogin();
        for (const cookie of result.setCookies) response.headers.append("Set-Cookie", cookie);
        return response;
      }

      rotatedCookies = result.setCookies;
      // Make the fresh cookies visible to this very request's Server Components.
      requestHeaders.set("cookie", mergeCookieHeader(request.headers.get("cookie") ?? "", rotatedCookies));
    }
  } else if (pathname === "/login" && request.nextUrl.searchParams.get("as") === "donor") {
    // A donor who is still signed in opens the donor sign-in page (a bookmark, a new tab). If only
    // the short-lived access cookie has lapsed, renew it here; the page then finds the session and
    // sends them straight to their donations. A dead session shows the form and drops its cookies.
    await ensureDonorAccess();
  } else if (pathname === "/login" && needsAccess && !isSpeculative(request)) {
    // Landing on /login with a live refresh cookie (typically: a router prefetch ran while the
    // access cookie was expired and cached the layout's redirect). Resume the session instead
    // of asking for the password again. A failed refresh shows the form and drops the dead cookies.
    const result = await rotate();
    if (!result.ok) {
      rotatedCookies = result.setCookies;
      if (result.status === 401) {
        const home = await resumeDonor();
        if (home) return home;
      }
    }
    if (result.ok) {
      const target = new URL(nextOrDefault(request.nextUrl.searchParams.get("next")), request.nextUrl);
      const redirect = withSecurityHeaders(NextResponse.redirect(target), csp, isDev);
      for (const cookie of result.setCookies) redirect.headers.append("Set-Cookie", cookie);
      return redirect;
    }
  }

  const options = { request: { headers: requestHeaders } };
  const destination = request.nextUrl.clone();
  destination.pathname = pathname.slice(scope.length) || "/dashboard";
  if (scope && !/^\/(dashboard|donors|donations|payments|projects|media-review|vendors|receipts|reports|allocations|admin)(\/|$)/.test(destination.pathname))
    return new NextResponse(null, { status: 404 });
  const response = scope ? NextResponse.rewrite(destination, options) : NextResponse.next(options);
  withSecurityHeaders(response, csp, isDev);
  if (pathname.startsWith(DONATION_FORM_PATH + "/")) response.headers.set("Referrer-Policy", "no-referrer");
  response.headers.set("x-request-id", requestId);
  for (const cookie of rotatedCookies) response.headers.append("Set-Cookie", cookie);
  return response;
}

export const config = {
  matcher: [
    "/view-as/:path*",
    {
      /*
       * Everything except the BFF (it sets its own headers and must never redirect),
       * Next's static output and files with an asset extension.
       */
      source:
        "/((?!bff/|_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp|avif|ico|woff2?|ttf|txt|xml|map|mjs)$).*)",
      /*
       * Router prefetches are skipped entirely: they must never rotate the refresh token and
       * need no CSP (they are RSC payloads, not documents). The portal layout still checks the
       * session for them.
       */
      missing: [
        { type: "header", key: "next-router-prefetch" },
        { type: "header", key: "next-router-segment-prefetch" },
      ],
    },
  ],
};
