import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { dehydrate, HydrationBoundary } from "@tanstack/react-query";
import { idSchema, type Allocation, type Beneficiary, type Paginated, type ProjectDetail } from "@hope/shared";
import { projectKeys, projectPaths } from "@/features/projects/api";
import { ProjectDetailView } from "@/features/projects/components/project-detail-view";
import { apiFetch } from "@/lib/api-client";
import { isApiError } from "@/lib/problem";
import { getQueryClient } from "@/lib/query-client";

export const metadata: Metadata = { title: "Project" };

export default async function ProjectPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!idSchema.safeParse(id).success) notFound();

  let project: ProjectDetail;
  try {
    project = await apiFetch<ProjectDetail>(projectPaths.detail(id));
  } catch (error) {
    if (isApiError(error) && error.status === 404) notFound();
    throw error;
  }

  const queryClient = getQueryClient();
  queryClient.setQueryData(projectKeys.detail(id), project);
  await Promise.all([
    queryClient.prefetchQuery({
      queryKey: projectKeys.beneficiaries(id),
      queryFn: () => apiFetch<{ data: Beneficiary[] }>(projectPaths.beneficiaries(id)),
    }),
    queryClient.prefetchQuery({
      queryKey: projectKeys.allocations(id),
      queryFn: () => apiFetch<Paginated<Allocation>>(projectPaths.allocations(id)),
    }),
  ]);

  return (
    <HydrationBoundary state={dehydrate(queryClient)}>
      <ProjectDetailView id={id} />
    </HydrationBoundary>
  );
}
