import { Card } from "@/components/ui/card";
import { Skeleton, SkeletonGroup } from "@/components/ui/skeleton";

export default function Loading() {
  return (
    <Card className="mx-auto max-w-xl p-5 sm:p-7">
      <SkeletonGroup label="donation form" className="grid gap-5">
        <Skeleton className="h-7 w-48" />
        {[0, 1, 2, 3].map((i) => (
          <Skeleton key={i} className="h-12" />
        ))}
        <Skeleton className="ms-auto h-11 w-32" />
      </SkeletonGroup>
    </Card>
  );
}
