import { Card } from "@/components/ui/card";
import { KpiSkeleton, PageHeaderSkeleton, Skeleton, SkeletonGroup } from "@/components/ui/skeleton";

/** The donor's home while it opens: greeting, figures, and donation cards with a picture. */
export default function Loading() {
  return (
    <div>
      <PageHeaderSkeleton />
      <div className="mb-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {[0, 1, 2].map((i) => (
          <KpiSkeleton key={i} />
        ))}
      </div>
      <SkeletonGroup label="your donations" className="flex flex-col gap-4">
        {[0, 1, 2].map((i) => (
          <Card key={i} className="flex flex-col overflow-hidden sm:flex-row">
            <Skeleton className="aspect-[16/9] w-full shrink-0 rounded-none sm:aspect-auto sm:w-56" />
            <div className="flex flex-1 flex-col gap-3 p-4 sm:p-5">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <Skeleton className="h-6 w-40" />
                  <Skeleton className="mt-2 h-4 w-56 max-w-full" />
                </div>
                <Skeleton className="h-5 w-20 rounded-full" />
              </div>
              <Skeleton className="h-2 w-full rounded-full" />
              <Skeleton className="h-3 w-44" />
              <Skeleton className="mt-2 h-4 w-64 max-w-full" />
              <Skeleton className="h-2 w-full rounded-full" />
            </div>
          </Card>
        ))}
      </SkeletonGroup>
    </div>
  );
}
