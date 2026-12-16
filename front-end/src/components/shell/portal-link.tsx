"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { use, useCallback, type ComponentProps } from "react";
import { withViewPrefix } from "@/lib/view-as";
import { SessionContext } from "./session-context";

/**
 * In-portal link. Inside an administrator's view of another user's portal it keeps the
 * `/view-as/<id>` prefix and does a full page load, so every screen is rendered for that user.
 */
export default function PortalLink({ href, ...props }: ComponentProps<typeof Link>) {
  const view = use(SessionContext)?.viewAs;
  if (view && typeof href === "string") {
    const target = withViewPrefix(href, view.id);
    return <Link {...props} prefetch={false} href={target} onNavigate={event => {
      event.preventDefault();
      window.location.assign(target);
    }} />;
  }
  return <Link {...props} href={href} />;
}

/** `router.push` that stays inside the view (see PortalLink). */
export function usePortalNavigate(): (href: string) => void {
  const router = useRouter();
  const viewId = use(SessionContext)?.viewAs?.id;
  return useCallback(
    (href: string) => (viewId ? window.location.assign(withViewPrefix(href, viewId)) : router.push(href)),
    [router, viewId],
  );
}
