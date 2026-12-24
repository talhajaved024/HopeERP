"use client";

import { SearchableSelect } from "@/components/ui/combobox";
import { type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { useQueryStates } from "nuqs";
import { Tabs } from "radix-ui";
import type { FamilySubmission, Paginated, ProjectUpload } from "@hope/shared";
import { PageHeader } from "@/components/page-header";
import { Pager } from "@/components/pager";
import { QueryError } from "@/components/query-error";
import { useLookups } from "@/components/shell/lookups-context";
import { useSession } from "@/components/shell/session-context";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Field } from "@/components/ui/form";
import { Select } from "@/components/ui/select";
import { TableSkeleton } from "@/components/ui/skeleton";
import { normalizeProjectFilters } from "@/features/projects/api";
import { useProjectList } from "@/features/projects/hooks/use-projects";
import { bffGet } from "@/lib/bff-client";
import { GRID_PAGE_SIZE } from "@/lib/page-cursor";
import { can } from "@/lib/rbac";
import { useCursorPager } from "@/lib/use-cursor-pager";
import { reviewKeys, reviewPath, type ReviewFilters } from "./api";
import { Families } from "./families";
import { MediaGrid } from "./media-grid";
import { filtersFor, reviewParams } from "./search-params";

function ProjectFilter({ id, select }: { id?: string; select: (id: string) => void }) {
  const projects = useProjectList(normalizeProjectFilters({}));
  const rows = projects.data?.pages.flatMap(page => page.data) ?? [];
  return (
    <div className="min-w-0 flex-1">
      <Field label="Project">
        {control => (
          <SearchableSelect {...control} value={id ?? ""} onChange={(next) => select(next)}>
            <option value="">All projects</option>
            {id && !rows.some((row) => row.id === id) && <option value={id}>Selected project</option>}
            {rows.map((row) => (
              <option key={row.id} value={row.id}>
                {row.projectCode} · {row.title}
              </option>
            ))}
          </SearchableSelect>
        )}
      </Field>
      {projects.hasNextPage && <Button variant="link" loading={projects.isFetchingNextPage} onClick={() => projects.fetchNextPage()}>Load more projects</Button>}
      {projects.isError && <Button variant="link" onClick={() => projects.refetch()}>Retry loading projects</Button>}
    </div>
  );
}

function ReviewList<T>({ filters, children }: {
  filters: ReviewFilters; children: (rows: T[], paged: boolean) => ReactNode;
}) {
  const [{ after }, setParams] = useQueryStates(reviewParams);
  const pager = useCursorPager(JSON.stringify(filters), after, value => void setParams({ after: value }));
  const query = useQuery({
    queryKey: reviewKeys.page(filters, pager.cursor),
    queryFn: ({ signal }) => bffGet<Paginated<T>>(reviewPath(filters, pager.cursor), signal),
    refetchInterval: 50 * 60_000,
  });
  if (query.isError) return <QueryError error={query.error} onRetry={query.refetch} />;
  if (!query.data) return <TableSkeleton label="submissions" columns={4} />;
  const { data, nextCursor } = query.data;
  return (
    <div key={pager.cursor} className="min-w-0">
      {children(data, !!nextCursor || !!pager.cursor)}
      <Pager pager={pager} count={data.length} pageSize={GRID_PAGE_SIZE} nextCursor={nextCursor} noun="submission" />
    </div>
  );
}

const tabStyle = "min-h-11 flex-1 border-b-2 border-transparent px-2 text-sm font-medium data-[state=active]:border-primary data-[state=active]:text-primary-text sm:flex-none sm:px-4";

export function ReviewView() {
  const { permissions } = useSession();
  const [params, setParams] = useQueryStates(reviewParams);
  const filters = filtersFor(params);
  const { statuses } = useLookups();
  if (!can(permissions, "media:review")) return null;
  const options = statuses("review_status").filter(({ code }) =>
    filters.tab === "media" || (code !== "processing" && code !== "failed") || filters.status === code);
  return (
    <>
      <PageHeader title="Review" description="Approve submissions for the project or tell the sender why they were rejected. Decisions are final." />
      <Card className="min-w-0">
        <Tabs.Root value={filters.tab} onValueChange={tab => void setParams({ tab, after: null,
          status: ["processing", "failed"].includes(filters.status) ? null : filters.status })}>
          <Tabs.List className="flex border-b border-border px-2" aria-label="Review submissions">
            <Tabs.Trigger className={tabStyle} value="media">Photos and videos</Tabs.Trigger>
            <Tabs.Trigger className={tabStyle} value="families">Families</Tabs.Trigger>
          </Tabs.List>
          <div className="grid gap-3 border-b border-border p-4 sm:grid-cols-[minmax(0,1fr)_14rem]">
            <ProjectFilter id={filters.projectId} select={project => void setParams({ project, after: null })} />
            <Field label="Status">
              {control => (
                <Select {...control} value={filters.status} onChange={next => void setParams({ status: next, after: null })}>
                  {options.map(({ code, label }) => <option key={code} value={code}>{label}</option>)}
                  <option value="all">All</option>
                </Select>
              )}
            </Field>
          </div>
          <Tabs.Content value="media">
            <ReviewList<ProjectUpload> key={JSON.stringify(filters)} filters={filters}>
              {(rows, paged) => <MediaGrid rows={rows} paged={paged} />}
            </ReviewList>
          </Tabs.Content>
          <Tabs.Content value="families">
            <ReviewList<FamilySubmission> key={JSON.stringify(filters)} filters={filters}>
              {rows => <Families rows={rows} />}
            </ReviewList>
          </Tabs.Content>
        </Tabs.Root>
      </Card>
    </>
  );
}
