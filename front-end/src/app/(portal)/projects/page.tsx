import type { Metadata } from "next";
import { dehydrate, HydrationBoundary } from "@tanstack/react-query";
import type { SearchParams } from "nuqs/server";
import type { Project } from "@hope/shared";
import { normalizeProjectFilters, projectKeys, projectPaths } from "@/features/projects/api";
import { ProjectsView } from "@/features/projects/components/projects-view";
import { loadProjectSearchParams } from "@/features/projects/search-params";
import { mapTileUrl } from "@/lib/map-config";
import { getQueryClient } from "@/lib/query-client";
import { GRID_PAGE_SIZE } from "@/lib/page-cursor";
import { prefetchFirstPage, prefetchGridPage } from "@/lib/server/prefetch";

export const metadata: Metadata = { title: "Projects" };

export default async function ProjectsPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const params = await loadProjectSearchParams(searchParams);
  // Must mirror ProjectsView: the board ignores the status filter.
  const filters = normalizeProjectFilters({
    search: params.q,
    status: params.view === "board" ? "" : params.status,
    area: params.area,
    type: params.type,
  });

  // What the view shows is rendered on the server; the client island continues from the same cache
  // entry: the URL's page of the table, or the first batch of the board and the map.
  const queryClient = getQueryClient();
  if (params.view === "table") {
    const cursor = params.after || null;
    await prefetchGridPage<Project>(queryClient, projectKeys.page(filters, cursor), projectPaths.list(filters, cursor, GRID_PAGE_SIZE));
  } else {
    await prefetchFirstPage<Project>(queryClient, projectKeys.list(filters), (cursor) => projectPaths.list(filters, cursor));
  }

  return (
    <HydrationBoundary state={dehydrate(queryClient)}>
      <ProjectsView mapTileUrl={mapTileUrl()} />
    </HydrationBoundary>
  );
}
