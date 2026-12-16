import { GridPageSkeleton } from "@/components/page-skeletons";

/** Fallback for any portal route without a `loading.tsx` of its own. */
export default function PortalLoading() {
  return <GridPageSkeleton />;
}
