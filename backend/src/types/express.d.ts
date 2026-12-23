import type { UserRole } from "@hope/shared";

declare global {
  namespace Express {
    interface AuthUser {
      /**
       * Set while an administrator views this user's portal: `id`/`role` are the viewed user's,
       * `actorId` is the administrator, who is recorded as the actor of any write.
       */
      viewAs?: { id: string; expiresAt: string; canWrite: boolean; actorId: string };
      id: string;
      role: UserRole;
      /** Session (refresh-token family) id. */
      sid: string;
      /** True when the session passed the TOTP step. */
      mfa: boolean;
    }

    /**
     * A signed-in donor (donor portal). `donorId` is the only donor whose data may be read; null
     * while the account is not linked to a donor record yet (it may then only add its phone number).
     */
    interface AuthDonor {
      accountId: string;
      donorId: string | null;
      /** Session (refresh-token family) id. */
      sid: string;
    }

    interface Request {
      /** Set by `authenticateDonor` on donor portal routes. */
      donor?: AuthDonor;
      /** The signed-in vendor, on vendor portal routes. Only this vendor's projects may be read. */
      vendor?: { id: string };
      /** Set by `authenticate` when a valid access token is presented. */
      user?: AuthUser;
      /** Memoised access-token verification shared by the limiter and `authenticate`. */
      authPromise?: Promise<AuthUser | undefined>;
    }
  }
}

export {};
