"use client";

import { useState } from "react";
import Link from "@/components/shell/portal-link";
import type { ColumnDef } from "@tanstack/react-table";
import dynamic from "next/dynamic";
import { chunkFallback } from "@/components/app-update";
import {
  Columns3,
  FolderKanban,
  Map as MapIcon,
  MoreHorizontal,
  Pencil,
  Plus,
  Search,
  TableProperties,
  X,
} from "lucide-react";
import { useQueryStates } from "nuqs";
import type { Project } from "@hope/shared";
import { DataTable } from "@/components/data-table";
import { ListFooter } from "@/components/list-footer";
import { Pager } from "@/components/pager";
import { PageHeader } from "@/components/page-header";
import { QueryError } from "@/components/query-error";
import { useCan } from "@/components/shell/session-context";
import { ExportMenu } from "@/components/export-menu";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { CodeText } from "@/components/ui/code-text";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { EmptyState } from "@/components/ui/empty-state";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { BoardSkeleton, MapSkeleton, PagerSkeleton } from "@/components/ui/skeleton";
import { StatusBadge } from "@/components/ui/status-badge";
import { useLookups } from "@/components/shell/lookups-context";
import { useDebouncedCallback } from "@/lib/hooks";
import { cn } from "@/lib/utils";
import { SEARCH_DEBOUNCE_MS } from "@/features/donors/api";
import { normalizeProjectFilters } from "@/features/projects/api";
import { FundingBar } from "@/features/projects/components/funding-bar";
import { ProjectBoard } from "@/features/projects/components/project-board";
import { ProjectFormSheet } from "@/features/lazy-forms";
import { useProjectList, useProjectPage } from "@/features/projects/hooks/use-projects";
import { GRID_PAGE_SIZE } from "@/lib/page-cursor";
import { useCursorPager } from "@/lib/use-cursor-pager";
import { projectSearchParams, type ProjectView } from "@/features/projects/search-params";

function buildColumns(canWrite: boolean, onEdit: (project: Project) => void): ColumnDef<Project>[] {
  const columns: ColumnDef<Project>[] = [
    {
      id: "code",
      header: "Code",
      cell: ({ row }) => <CodeText>{row.original.projectCode}</CodeText>,
    },
    {
      id: "title",
      header: "Project",
      cell: ({ row }) => (
        <div className="min-w-44">
          <Link
            href={`/projects/${row.original.id}`}
            className="rounded-sm font-medium text-fg underline-offset-4 hover:text-primary-text hover:underline"
          >
            {row.original.title}
          </Link>
          <p className="truncate text-xs text-muted">
            {[row.original.projectType, row.original.deploymentArea].filter(Boolean).join(" · ")}
          </p>
        </div>
      ),
    },
    {
      id: "status",
      header: "Status",
      cell: ({ row }) => <StatusBadge status={row.original.status} />,
    },
    {
      id: "progress",
      header: "Progress",
      meta: { align: "end", className: "hidden sm:table-cell" },
      cell: ({ row }) => <span className="tabular">{row.original.progressPct}%</span>,
    },
    {
      id: "funding",
      header: "Funding",
      meta: { className: "hidden md:table-cell" },
      cell: ({ row }) => (
        <FundingBar
          compact
          className="w-56"
          allocated={row.original.allocated}
          estimatedCost={row.original.estimatedCost}
          currency={row.original.currency}
        />
      ),
    },
    {
      id: "donors",
      header: "Donors",
      meta: { align: "end", className: "hidden lg:table-cell" },
      cell: ({ row }) => <span className="tabular">{row.original.donorCount}</span>,
    },
  ];

  if (canWrite) {
    columns.push({
      id: "actions",
      header: () => <span className="sr-only">Actions</span>,
      meta: { align: "end", className: "w-12" },
      cell: ({ row }) => (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="ghost" size="icon-sm" aria-label={`Actions for ${row.original.title}`}>
              <MoreHorizontal aria-hidden="true" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent>
            <DropdownMenuItem onSelect={() => onEdit(row.original)}>
              <Pencil aria-hidden="true" />
              Edit
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      ),
    });
  }
  return columns;
}

const VIEWS: { value: ProjectView; label: string; icon: typeof Columns3 }[] = [
  { value: "table", label: "Table", icon: TableProperties },
  { value: "board", label: "Board", icon: Columns3 },
  { value: "map", label: "Map", icon: MapIcon },
];

// MapLibre is heavy and browser-only: load it when the map view is first opened.
const ProjectMap = dynamic(() => import("@/features/projects/components/project-map").catch(chunkFallback), {
  ssr: false,
  loading: () => <MapSkeleton />,
});

export function ProjectsView({ mapTileUrl }: { mapTileUrl: string }) {
  const { statuses } = useLookups();
  const canWrite = useCan("projects:write");
  const [params, setParams] = useQueryStates(projectSearchParams, {
    shallow: true,
    history: "replace",
  });
  const isBoard = params.view === "board";
  // The board already groups by status, so the status filter only applies to the table.
  const filters = normalizeProjectFilters({
    search: params.q,
    status: isBoard ? "" : params.status,
    area: params.area,
    type: params.type,
  });

  // Text typed in the boxes; the URL (and therefore the query) follows 250 ms later.
  const [draft, setDraft] = useState({ q: params.q, area: params.area, type: params.type });
  const commit = useDebouncedCallback((next: typeof draft) => {
    void setParams({ q: next.q || null, area: next.area || null, type: next.type || null });
  }, SEARCH_DEBOUNCE_MS);
  const change = (patch: Partial<typeof draft>) => {
    const next = { ...draft, ...patch };
    setDraft(next);
    commit(next);
  };
  const hasFilters = Boolean(draft.q || draft.area || draft.type || (!isBoard && params.status));
  const clear = () => {
    change({ q: "", area: "", type: "" });
    void setParams({ status: null });
  };

  const [editing, setEditing] = useState<Project | null>(null);
  const createOpen = canWrite && params.new;
  const setCreateOpen = (open: boolean) => void setParams({ new: open ? true : null });

  // The table shows one page of 20 at a time; the board and the map need every project, so they
  // keep loading in batches ("load more").
  const isTable = params.view === "table";
  const pager = useCursorPager(
    JSON.stringify(filters),
    params.after,
    (after) => void setParams({ after }),
  );
  const pageQuery = useProjectPage(filters, pager.cursor, isTable);
  const allQuery = useProjectList(filters, !isTable);
  const query = isTable ? pageQuery : allQuery;
  const projects = isTable
    ? (pageQuery.data?.data ?? [])
    : (allQuery.data?.pages.flatMap((page) => page.data) ?? []);
  const columns = buildColumns(canWrite, setEditing);
  const turningPage = isTable && pageQuery.isFetching && pageQuery.isPlaceholderData;
  const refreshing =
    query.isFetching &&
    !allQuery.isFetchingNextPage &&
    !query.isPending &&
    !(isTable && pageQuery.isPlaceholderData);

  const newButton = canWrite ? (
    <Button onClick={() => setCreateOpen(true)}>
      <Plus aria-hidden="true" />
      New project
    </Button>
  ) : null;
  const empty = (
    <EmptyState
      icon={FolderKanban}
      title={hasFilters ? "No projects match these filters" : "No projects yet"}
      description={
        hasFilters
          ? "Try a different search, or clear the filters."
          : "Add the first project to start allocating donations."
      }
      action={hasFilters ? null : newButton}
    />
  );

  return (
    <>
      <PageHeader
        title="Projects"
        description="Wells, solar installations, shelters and other work funded by donations."
        actions={
          <>
            <ExportMenu resource="projects" filters={{ ...filters }} />
            {newButton}
          </>
        }
      />

      <Card>
        <div
          className="flex flex-wrap items-center gap-2 border-b border-border p-3 sm:p-4"
          role="search"
          aria-label="Filter projects"
        >
          <div className="relative min-w-48 flex-1">
            <Search
              className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-muted"
              aria-hidden="true"
            />
            <Input
              type="search"
              value={draft.q}
              onChange={(event) => change({ q: event.target.value })}
              placeholder="Search by title or code"
              aria-label="Search projects"
              maxLength={100}
              className="ps-9"
            />
          </div>
          {isBoard ? null : (
            <div className="w-full sm:w-40">
              <Select
                value={params.status}
                onChange={(event) => void setParams({ status: event.target.value || null })}
                aria-label="Filter by status"
              >
                <option value="">All statuses</option>
                {statuses("project_status").map(({ code: status, label }) => (
                  <option key={status} value={status}>
                    {label}
                  </option>
                ))}
              </Select>
            </div>
          )}
          <Input
            value={draft.type}
            onChange={(event) => change({ type: event.target.value })}
            placeholder="Type"
            aria-label="Filter by project type"
            maxLength={80}
            className="w-full sm:w-36"
          />
          <Input
            value={draft.area}
            onChange={(event) => change({ area: event.target.value })}
            placeholder="Area"
            aria-label="Filter by deployment area"
            maxLength={160}
            className="w-full sm:w-36"
          />
          {hasFilters ? (
            <Button variant="ghost" size="sm" onClick={clear}>
              <X aria-hidden="true" />
              Clear
            </Button>
          ) : null}
          <div
            role="group"
            aria-label="View"
            className="ms-auto flex rounded-input border border-border p-0.5"
          >
            {VIEWS.map(({ value, label, icon: Icon }) => (
              <Button
                key={value}
                variant={params.view === value ? "secondary" : "ghost"}
                size="sm"
                aria-pressed={params.view === value}
                onClick={() => void setParams({ view: value === "table" ? null : value })}
              >
                <Icon aria-hidden="true" />
                {label}
              </Button>
            ))}
          </div>
        </div>

        <div
          className={cn("transition-opacity", refreshing && "opacity-60")}
          aria-busy={query.isFetching}
        >
          {query.isError ? (
            <QueryError error={query.error} onRetry={() => void query.refetch()} />
          ) : !isTable && query.isPending ? (
            // Each view loads in its own shape: columns of cards, or the map canvas.
            isBoard ? (
              <BoardSkeleton />
            ) : (
              <MapSkeleton />
            )
          ) : (
            <>
              {isBoard ? (
                projects.length === 0 ? (
                  empty
                ) : (
                  <ProjectBoard projects={projects} canWrite={canWrite} />
                )
              ) : params.view === "map" ? (
                projects.length === 0 ? (
                  empty
                ) : (
                  <ProjectMap projects={projects} tileUrl={mapTileUrl} />
                )
              ) : (
                <DataTable
                  loading={pageQuery.isPending || pageQuery.isPlaceholderData}
                  columns={columns}
                  data={projects}
                  getRowId={(project) => project.id}
                  caption="Projects"
                  empty={pager.hasPrevious ? null : empty}
                />
              )}
              {isTable && pageQuery.isPending ? (
                <PagerSkeleton />
              ) : isTable ? (
                <Pager
                  pager={pager}
                  count={projects.length}
                  pageSize={GRID_PAGE_SIZE}
                  nextCursor={pageQuery.data?.nextCursor ?? null}
                  noun="project"
                  loading={turningPage}
                />
              ) : projects.length > 0 ? (
                <ListFooter
                  count={projects.length}
                  noun="project"
                  hasNextPage={allQuery.hasNextPage}
                  isFetchingNextPage={allQuery.isFetchingNextPage}
                  onLoadMore={() => void allQuery.fetchNextPage()}
                />
              ) : null}
            </>
          )}
        </div>
      </Card>

      {canWrite ? (
        <>
          <ProjectFormSheet open={createOpen} onOpenChange={setCreateOpen} />
          <ProjectFormSheet
            open={editing !== null}
            onOpenChange={(open) => !open && setEditing(null)}
            project={editing}
          />
        </>
      ) : null}
    </>
  );
}
