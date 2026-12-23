import { Skeleton, SkeletonGroup } from "@/components/ui/skeleton";

export default function Loading() {
  return (
    <SkeletonGroup label="vendor portal" className="grid gap-4">
      <Skeleton className="h-8 w-44" />
      <Skeleton className="h-32" />
      <Skeleton className="h-32" />
    </SkeletonGroup>
  );
}
