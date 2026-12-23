import { browserViewPrefix } from "@/lib/view-as";
import {
  type Allocation,
  type Beneficiary,
  type BeneficiaryCreate,
  type BeneficiaryUpdate,
  type CompletionReport,
  type CompletionReportQueued,
  type ImageUpdate,
  type Paginated,
  type ProjectImage,
  type Project,
  type ProjectCreate,
  type ProjectDetail,
  type ProjectStatus,
  type ProjectUpdate,
} from "@hope/shared";
import { bffDelete, bffGet, bffPatch, bffPost } from "@/lib/bff-client";
import { isApiError } from "@/lib/problem";
import { isLookupCode, toQueryString } from "@/lib/utils";

export const PROJECTS_PAGE_SIZE = 50;

export interface ProjectFilters {
  search: string;
  status: ProjectStatus | "";
  area: string;
  type: string;
  title?: string;
  open?: "true";
}

/** Same normalisation on server and client, so the hydrated query key matches. */
export function normalizeProjectFilters(
  input: Partial<Record<keyof ProjectFilters, string>>,
): ProjectFilters {
  const status = (input.status ?? "").trim();
  return {
    search: (input.search ?? "").trim().slice(0, 100),
    status: isLookupCode(status) ? (status as ProjectStatus) : "",
    area: (input.area ?? "").trim().slice(0, 160),
    ...(input.title?.trim() ? { title: input.title.trim().slice(0, 200) } : {}),
    ...(input.open === "true" ? { open: "true" } : {}),
    type: (input.type ?? "").trim().slice(0, 80),
  };
}

export const projectKeys = {
  all: ["projects"] as const,
  lists: () => ["projects", "list"] as const,
  list: (filters: ProjectFilters) => ["projects", "list", filters] as const,
  /** One grid page: the filters and the page's cursor (empty on the first page). */
  page: (filters: ProjectFilters, cursor: string | null) =>
    ["projects", "list", filters, "page", cursor ?? ""] as const,
  detail: (id: string) => ["projects", "detail", id] as const,
  beneficiaries: (id: string) => ["projects", "beneficiaries", id] as const,
  allocations: (id: string) => ["projects", "allocations", id] as const,
  videos: (id: string) => ["projects", "videos", id] as const,
  uploads: (id: string) => ["projects", "uploads", id] as const,
  images: (id: string) => ["projects", "images", id] as const,
  report: (id: string) => ["projects", "report", id] as const,
};

/** API paths — shared by the server prefetch (`apiFetch`) and the browser (`/bff${browserViewPrefix()}`). */
export const projectPaths = {
  list: (filters: ProjectFilters, cursor?: string | null, limit: number = PROJECTS_PAGE_SIZE) =>
    `/projects${toQueryString({ ...filters, limit, cursor })}`,
  detail: (id: string) => `/projects/${encodeURIComponent(id)}`,
  beneficiaries: (id: string) => `/projects/${encodeURIComponent(id)}/beneficiaries`,
  beneficiary: (id: string, beneficiaryId: string) =>
    `/projects/${encodeURIComponent(id)}/beneficiaries/${encodeURIComponent(beneficiaryId)}`,
  allocations: (id: string) => `/allocations${toQueryString({ projectId: id, limit: 100 })}`,
  videos: (id: string) => `/projects/${encodeURIComponent(id)}/videos`,
  uploads: (id: string) => `/projects/${encodeURIComponent(id)}/uploads`,
  images: (id: string) => `/projects/${encodeURIComponent(id)}/images`,
  image: (id: string, imageId: string) =>
    `/projects/${encodeURIComponent(id)}/images/${encodeURIComponent(imageId)}`,
  report: (id: string) => `/projects/${encodeURIComponent(id)}/completion-report`,
};

export const fetchProjectImages = (id: string, signal?: AbortSignal) =>
  bffGet<{ data: ProjectImage[] }>(projectPaths.images(id), signal);

export const updateProjectImage = (id: string, imageId: string, body: ImageUpdate) =>
  bffPatch<ProjectImage>(projectPaths.image(id, imageId), body);

export const deleteProjectImage = (id: string, imageId: string) =>
  bffDelete(projectPaths.image(id, imageId));

/** Resolves to null when the project has no report yet. */
export async function fetchCompletionReport(
  id: string,
  signal?: AbortSignal,
): Promise<CompletionReport | null> {
  try {
    return await bffGet<CompletionReport>(projectPaths.report(id), signal);
  } catch (error) {
    if (isApiError(error) && error.status === 404) return null;
    throw error;
  }
}

export const generateCompletionReport = (id: string, summary: string) =>
  bffPost<CompletionReportQueued>(projectPaths.report(id), { summary });

/** Browser URLs (through the portal's own /bff): the framed preview and the download redirect. */
export const reportPreviewUrl = (id: string, summary: string) =>
  `/bff${browserViewPrefix()}${projectPaths.report(id)}/preview${toQueryString({ summary })}`;
export const reportDownloadUrl = (id: string) =>
  `/bff${browserViewPrefix()}${projectPaths.report(id)}/download`;

export const fetchProjects = (
  filters: ProjectFilters,
  cursor: string | null,
  signal?: AbortSignal,
  limit?: number,
) => bffGet<Paginated<Project>>(projectPaths.list(filters, cursor, limit), signal);

export const fetchProject = (id: string, signal?: AbortSignal) =>
  bffGet<ProjectDetail>(projectPaths.detail(id), signal);

export const createProject = (body: ProjectCreate, idempotencyKey: string) =>
  bffPost<Project>("/projects", body, { idempotencyKey });

export const updateProject = (id: string, body: ProjectUpdate) =>
  bffPatch<Project>(projectPaths.detail(id), body);

export const fetchBeneficiaries = (id: string, signal?: AbortSignal) =>
  bffGet<{ data: Beneficiary[] }>(projectPaths.beneficiaries(id), signal);

export const createBeneficiary = (id: string, body: BeneficiaryCreate) =>
  bffPost<Beneficiary>(projectPaths.beneficiaries(id), body);

export const updateBeneficiary = (id: string, beneficiaryId: string, body: BeneficiaryUpdate) =>
  bffPatch<Beneficiary>(projectPaths.beneficiary(id, beneficiaryId), body);

export const deleteBeneficiary = (id: string, beneficiaryId: string) =>
  bffDelete(projectPaths.beneficiary(id, beneficiaryId));

export const fetchProjectAllocations = (id: string, signal?: AbortSignal) =>
  bffGet<Paginated<Allocation>>(projectPaths.allocations(id), signal);
