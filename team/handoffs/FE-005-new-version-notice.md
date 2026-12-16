# FE-005 — "A new version is available" notice after a deployment

| | |
|---|---|
| **Status** | Ready (after FE-004) |
| **Reference** | `E:\Project_Management\apps\web\src\app\app-update.tsx` (owner's app on the same VPS) |
| **Written by** | Claude Code, 2026-12-16 |
| **For** | Codex (lead front-end developer) |
| **Owner's request** | "for deployment we need to make sure our users experience isn't hindered, the session is secured and they may see a popup in case of a new deployment build is up telling them to refresh their pages like an info tag" |
| **Backend** | None. The version comes from the portal's own build (section 3). Claude passes it in at build time on the VPS. |
| **Depends on** | — |
| **Size** | S–M |

## 1. Goal

Deployments will happen while staff and donors are using the portal. The server side swaps over with
no downtime, and nobody is signed out: sessions live in PostgreSQL and are signed with keys a
deployment never changes. A browser tab opened before the deployment, though, still runs the **old**
JavaScript.

When a newer version is live, the tab shows a calm, non-blocking **info notice**:

> **HOPE Club ERP was updated.** Reload to get the latest version. You stay signed in; save what you are typing first. **[Later] [Reload]**

It is never forced.

**Reference implementation.** The owner's other app on the same VPS already does this in production:
`E:\Project_Management\apps\web\src\app\app-update.tsx` (and its test, `app-update.test.tsx`). Read it and
match its behaviour and wording. It is a Vite app that reads `/version.json`; here the equivalent is a Next.js
route (section 3.3). Don't copy code that doesn't fit our stack, and keep our own design-system components. The user finishes what they're doing and refreshes when they're ready.

## 2. Decisions already made (don't reopen)

- **No automatic reload.** A reload could throw away a half-filled donation or payment form. The user
  decides. The one exception is Next's own skew protection on client-side navigation (section 3.2).
  That happens only when the user moves to another page anyway.
- **Info tone, not a warning.** Nothing is wrong. Use the existing info styling (like the `FormAlert`
  info tone or an info toast). Don't use red or amber.
- **Shown on every portal surface:** the staff portal, the donor portal (`/my`) and the signed-out
  pages.
- **Dismissible.** "Later" hides it until an even newer build is deployed (as in the reference).
- **Placement:** a slim sticky bar under the top bar (the reference's `sticky top-14` banner), not a modal.

## 3. How the version is known

### 3.1 The build carries a version

- The VPS build passes the release's git commit (short SHA) as a **build argument**: `APP_VERSION`.
- In `front-end/Dockerfile`, accept `ARG APP_VERSION=dev` in the build stage and expose it to the
  build as `ENV APP_VERSION=$APP_VERSION`, so `next build` bakes it in. Also make it available at run
  time in the runtime stage, for the route in 3.3.
- In `next.config`, set **`deploymentId: process.env.APP_VERSION`** when it is set and isn't `dev`.
  This turns on Next's built-in version-skew protection (3.2).
- Embed the version the page was built with in the client bundle (for example
  `process.env.NEXT_PUBLIC_APP_VERSION`, set from `APP_VERSION` in `next.config`'s `env`). A commit
  SHA isn't a secret, so this is allowed by the "no secrets in `NEXT_PUBLIC_*`" rule.

### 3.2 Next's skew protection (free)

With `deploymentId` set, Next sends the build's id with its requests. When a client-side navigation
finds the server on a different id, Next performs a full page load instead of mixing old and new
code. Nothing to build here; just don't fight it.

### 3.3 A tiny version route

- Add `GET /bff/version` → `{ "version": "<APP_VERSION>" }`, with `Cache-Control: no-store`.
- It's public, doesn't touch the API, and reads only the env var.
- It goes in its own route file, next to the catch-all `[...path]`, so it never proxies to the API.

### 3.4 When to check

- Check on start, when the tab becomes visible again (`visibilitychange`), when the network comes back
  (`online`), and every **5 minutes** while it is visible. Never poll a hidden tab.
- Add small jitter (±30 s), so 1,000 open tabs don't all ask at the same second.
- If the route answers a version different from the embedded one, show the notice.
- A network error or non-200 answer means "unknown". Stay quiet and try at the next check. During a
  deployment the route may briefly fail, and that must never show anything.
- **Old code failing to load.** If loading a lazy chunk fails (a `ChunkLoadError`, or a dynamic
  `import()` rejecting), show the same notice instead of an error screen. After a deployment the old
  chunks are gone. Lazy forms in `src/features/lazy-forms.ts` are the likely place.
- **In development** (`APP_VERSION` unset or `dev`): don't check and don't show anything.

## 4. Acceptance criteria

- [ ] AC1 With two builds (A and B), a tab loaded on A shows the notice within one check after the
      server moves to B (simulate with a mocked `/bff/version` in a unit test). It never shows when
      the versions match, when the route fails, or in development.
- [ ] AC2 "Reload" reloads the page. "Later" hides the notice until an even newer build is live.
- [ ] AC3 Checks run only while the tab is visible: on start, every 5 minutes (± jitter), on becoming
      visible and on `online`.
- [ ] AC4 A failed lazy chunk shows the notice, not an error page.
- [ ] AC5 Accessible: the notice is announced politely (`role="status"`), reachable by keyboard, and
      fits at 360 px in both themes. It doesn't cover the page's primary buttons on a phone: use the
      toast area or a slim bar.
- [ ] AC6 `deploymentId` is set only when `APP_VERSION` is a real version. `/bff/version` answers
      `no-store` and never proxies to the API.
- [ ] Unit tests (the version checker with fake timers and visibility, and the notice component).
      Typecheck, lint and unit tests pass, with counts in the report. `01-frontend.md` "as built" notes
      are updated.

## 5. Out of scope

- The deployment pipeline itself (Claude): GitHub Actions, the VPS update script, Nginx, rolling
  restarts.
- Forcing reloads, release notes or a "what's new" panel.

---

## Codex report

**Date:** YYYY-MM-DD

### Summary

### Acceptance criteria
| AC | Met? | How it was checked |
|---|---|---|

### Files changed

### Tests

### Requests to Claude

### Found along the way
