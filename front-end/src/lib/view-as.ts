/** `/view-as/<uuid>` at the start of a path, or "" when the path is not inside a view. */
export function viewPrefix(path: string): string {
  return /^\/view-as\/[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}(?=\/|$)/i.exec(path)?.[0] ?? "";
}

export function browserViewPrefix(): string {
  return typeof window === "undefined" ? "" : viewPrefix(window.location.pathname);
}

/** The portal path without the view prefix, for matching against NAV_ITEMS (`/donors/…`). */
export function stripViewPrefix(path: string): string {
  return path.slice(viewPrefix(path).length) || "/";
}

/** Keeps an in-portal link inside the view it is rendered in. External and relative links pass through. */
export function withViewPrefix(href: string, viewId: string | undefined): string {
  return viewId && href.startsWith("/") && !viewPrefix(href) ? `/view-as/${viewId}${href}` : href;
}
