import type { LookupItem, LookupItemCreate, LookupItemUpdate, LookupList, ProjectSeries, ProjectSeriesInfo, ProjectSeriesUpdate } from "@hope/shared";
import { bffGet, bffPatch, bffPost } from "@/lib/bff-client";

/** Admin → Lookups: the lists an administrator manages (the forms read them from GET /lookups). */
const base = (list: LookupList) => `/admin/lookups/${list}`;

export const lookupItemsKey = (list: LookupList) => ["admin-lookups", list] as const;

export const fetchLookupItems = (list: LookupList, signal?: AbortSignal) => bffGet<{ data: LookupItem[] }>(base(list), signal);
export const createLookupItem = (list: LookupList, body: LookupItemCreate) => bffPost<LookupItem>(base(list), body);
export const updateLookupItem = (list: LookupList, code: string, body: LookupItemUpdate) =>
  bffPatch<LookupItem>(`${base(list)}/${encodeURIComponent(code)}`, body);

export const projectSeriesKey = ["admin-project-series"] as const;
export const fetchProjectSeries = (signal?: AbortSignal) =>
  bffGet<{ data: ProjectSeriesInfo[] }>("/admin/project-series", signal);
export const updateProjectSeries = (code: ProjectSeries, body: ProjectSeriesUpdate) =>
  bffPatch<ProjectSeriesInfo>("/admin/project-series/" + code, body);
