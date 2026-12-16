"use client";

import { lazy, Suspense, type ComponentType } from "react";
import { chunkFallback } from "@/components/app-update";
import { useEver } from "@/lib/use-ever";

/**
 * Wraps a sheet or dialog so that its code is downloaded the first time it is opened, not with
 * the page. Forms bring the form and validation libraries with them (~60 kB gzip); a list that
 * is only being read should not pay for that (performance budget, docs/01-frontend.md §1).
 *
 * `isOpen` reads the component's own "open" signal from its props. Once opened, the component
 * stays mounted, so closing still animates and reopening is instant.
 */
export function lazyOnOpen<P extends object>(
  load: () => Promise<ComponentType<P>>,
  isOpen: (props: P) => boolean,
): ComponentType<P> {
  const Implementation = lazy(async () => ({ default: await load().catch(chunkFallback) }));
  function LazyOnOpen(props: P) {
    if (!useEver(isOpen(props))) return null;
    return (
      <Suspense fallback={null}>
        <Implementation {...props} />
      </Suspense>
    );
  }
  return LazyOnOpen;
}
