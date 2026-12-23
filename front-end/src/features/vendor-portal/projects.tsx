"use client";

import { useState, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { ChevronRight } from "lucide-react";
import type { VendorProject } from "@hope/shared";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { CodeText } from "@/components/ui/code-text";
import { FormAlert } from "@/components/ui/form";
import { ToneBadge } from "@/components/ui/status-badge";
import Loading from "@/app/vendor/loading";
import { isApiError } from "@/lib/problem";
import { vendorRequest } from "@/lib/vendor-client";

export function ReadError({ error, retry }: { error: unknown; retry: () => void }) {
  const missing = isApiError(error) && (error.status === 404 || error.status === 403);
  return (
    <FormAlert>
      {missing ? "This project is unavailable." : "We couldn’t load your projects."}
      {!missing && <Button className="ms-2 h-11" variant="secondary" onClick={retry}>Try again</Button>}
    </FormAlert>
  );
}

export function Batches<T>({ items, render }: { items: T[]; render: (item: T) => ReactNode }) {
  const [limit, setLimit] = useState(20);
  return (
    <>
      {items.slice(0, limit).map(render)}
      {items.length > limit && <Button className="h-11" variant="secondary" onClick={() => setLimit(limit + 20)}>Show more</Button>}
    </>
  );
}

export function ProjectTitle({ project, detail }: { project: VendorProject; detail?: boolean }) {
  const Heading = detail ? "h1" : "h2";
  const info = [project.projectType, project.deploymentArea].filter(Boolean).join(" · ");
  return (
    <div className="grid min-w-0 gap-1">
      <div className="flex flex-wrap items-center gap-2">
        <CodeText className="text-sm text-primary-text">{project.projectCode}</CodeText>
        <ToneBadge label={project.statusLabel} tone="neutral" />
      </div>
      <Heading className="font-display text-xl font-semibold text-heading">{project.title}</Heading>
      {info && <p className="text-sm text-muted">{info}</p>}
    </div>
  );
}

export const vendorProjectsKey = (vendorId: string) => ["vendor-portal", vendorId, "projects"] as const;

export function Projects({ vendorId }: { vendorId: string }) {
  const query = useQuery({
    queryKey: vendorProjectsKey(vendorId),
    queryFn: ({ signal }) => vendorRequest<{ data: VendorProject[] }>("/projects", { signal }),
  });
  if (query.isError) return <ReadError error={query.error} retry={query.refetch} />;
  if (!query.data) return <Loading />;
  if (!query.data.data.length) return <Card className="p-5">No projects have been given to you yet.</Card>;
  return (
    <Batches items={query.data.data} render={project => (
      <a key={project.id} href={"/vendor/projects/" + project.id} className="lift rounded-card">
        <Card className="grid gap-3 p-4">
          <div className="flex items-center justify-between gap-2">
            <ProjectTitle project={project} />
            <ChevronRight aria-hidden className="size-5 shrink-0 text-primary-text" />
          </div>
          <p className="border-t border-border pt-3 text-sm tabular-nums">
            {project.uploads.waiting} waiting · {project.uploads.approved} approved · {project.uploads.rejected} not accepted
          </p>
        </Card>
      </a>
    )} />
  );
}
