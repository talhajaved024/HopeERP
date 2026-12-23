import type { RequestHandler } from "express";
import type { Permission } from "@hope/shared";
import { HttpProblem, forbidden, mfaRequired, unauthorized } from "../lib/problem";

const donorNotLinked = () =>
  new HttpProblem({
    status: 403,
    slug: "donor-not-linked",
    title: "Your donor record is not linked yet",
    detail: "Add your phone number first, so we can find your donations.",
  });
import { hasPermission, requiresMfa } from "../modules/lookups/catalog";

/** Marker read by the router test that fails when any /v1 route lacks an access declaration. */
export const ACCESS = Symbol("hope.access");

export type AccessDeclaration =
  | { kind: "public" }
  | { kind: "session"; permissions: readonly Permission[] }
  /** A signed-in donor (the donor portal). Never a staff session. */
  | { kind: "donor" }
  /** A signed-in vendor (the vendor portal). Never a staff or donor session. */
  | { kind: "vendor" };

export type MarkedHandler = RequestHandler & { [ACCESS]?: AccessDeclaration };

/**
 * Per-route authorisation. Always checks permissions, never role names. Which role holds which
 * permission, and which roles need two-step verification, is data (app.roles,
 * app.role_permissions) read through the cached catalog.
 *  - no session → 401
 *  - session of a role that requires TOTP but did not pass it → 403 `mfa-required`
 *  - missing any listed permission → 403
 * `authorize()` with no arguments means "any signed-in user".
 */
export function authorize(...permissions: Permission[]): MarkedHandler {
  const handler: MarkedHandler = (req, _res, next) => {
    const user = req.user;
    if (!user) return next(unauthorized());
    void (async () => {
      if (!user.mfa && (await requiresMfa(user.role))) return mfaRequired();
      for (const permission of permissions) {
        if (!(await hasPermission(user.role, permission))) return forbidden();
      }
      return undefined;
    })().then(next, next);
  };
  handler[ACCESS] = { kind: "session", permissions };
  return handler;
}

/**
 * A donor portal route: requires the donor session set by `authenticateDonor`. A staff session
 * does not count — donors and staff are different accounts with different cookies.
 * By default the account must also be linked to its donor record; `{ linked: false }` lets an
 * account that is not linked yet in (the phone step and its own session only), and such an account
 * gets 403 `donor-not-linked` everywhere else.
 */
export function donorRoute(options: { linked?: boolean } = {}): MarkedHandler {
  const linked = options.linked ?? true;
  const handler: MarkedHandler = (req, _res, next) => {
    if (!req.donor) return next(unauthorized());
    if (linked && !req.donor.donorId) return next(donorNotLinked());
    return next();
  };
  handler[ACCESS] = { kind: "donor" };
  return handler;
}

/** A vendor portal route: requires the vendor session set in `vendor-portal/routes.ts`. */
export function vendorRoute(): MarkedHandler {
  const handler: MarkedHandler = (req, _res, next) => (req.vendor ? next() : next(unauthorized()));
  handler[ACCESS] = { kind: "vendor" };
  return handler;
}

/** Explicitly declares a route as reachable without a session (login, password reset…). */
export function publicRoute(): MarkedHandler {
  const handler: MarkedHandler = (_req, _res, next) => next();
  handler[ACCESS] = { kind: "public" };
  return handler;
}
