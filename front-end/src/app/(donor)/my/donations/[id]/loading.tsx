import { Card, CardContent, CardHeader } from "@/components/ui/card";
import { CardListSkeleton, PageHeaderSkeleton, Skeleton, SkeletonGroup } from "@/components/ui/skeleton";

/** One donation while it opens: summary and receipts on the left, projects and the gallery on the right. */
export default function Loading() {
  return (
    <div>
      <PageHeaderSkeleton eyebrow />
      <SkeletonGroup label="donation journey" className="mb-4 grid gap-3 rounded-card border border-border p-4">
        <Skeleton className="h-5 w-40" />
        <div className="grid gap-2 md:grid-cols-5">
          {[0,1,2,3,4].map(i => <Skeleton key={i} className="h-12 md:h-28" />)}
        </div>
        <Skeleton className="h-5 w-20" />
        <Skeleton className="h-4 w-full max-w-sm" />
      </SkeletonGroup>
      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,2fr)]">
        <Card className="self-start">
          <CardHeader aria-hidden="true">
            <Skeleton className="h-5 w-24" />
          </CardHeader>
          <CardContent>
            <div aria-hidden="true" className="grid grid-cols-2 gap-x-4 gap-y-5">
              {[0, 1, 2, 3].map((i) => (
                <div key={i}>
                  <Skeleton className="h-3 w-16" />
                  <Skeleton className="mt-2 h-5 w-24" />
                </div>
              ))}
            </div>
            <Skeleton className="mt-5 h-2 w-full rounded-full" />
          </CardContent>
        </Card>
        <div className="flex min-w-0 flex-col gap-4">
          <Card>
            <CardHeader aria-hidden="true">
              <div>
                <Skeleton className="h-5 w-52" />
                <Skeleton className="mt-2 h-4 w-72 max-w-full" />
              </div>
            </CardHeader>
            <CardListSkeleton rows={2} label="projects" variant="meter" />
          </Card>
          <Card>
            <CardHeader aria-hidden="true">
              <Skeleton className="h-5 w-40" />
            </CardHeader>
            <CardContent>
              <SkeletonGroup label="photos and videos" className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
                {[0, 1, 2, 3].map((i) => (
                  <Skeleton key={i} className="aspect-[4/3] w-full rounded-input" />
                ))}
              </SkeletonGroup>
            </CardContent>
          </Card>
        </div>
      </div>
    </div>
  );
}
