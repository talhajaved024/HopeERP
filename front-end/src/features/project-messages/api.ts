import { queryOptions } from "@tanstack/react-query";
import type {
  ProjectMessage,
  ProjectMessageCreate,
  ProjectMessageDetail,
  ProjectWhatsapp,
} from "@hope/shared";
import { projectKeys, projectPaths } from "@/features/projects/api";
import { bffGet, bffPost } from "@/lib/bff-client";

const windowPath = (id: string) => projectPaths.detail(id) + "/whatsapp";
const messagePath = (id: string) => "/project-messages/" + encodeURIComponent(id);
const poll = 10_000;

export const whatsappOptions = (id: string) =>
  queryOptions({
    queryKey: [...projectKeys.all, "whatsapp", id],
    queryFn: ({ signal }) => bffGet<ProjectWhatsapp>(windowPath(id), signal),
    refetchInterval: (query) => (query.state.data?.report?.ready === false ? poll : false),
  });

export const historyOptions = (id: string) =>
  queryOptions({
    queryKey: [...projectKeys.all, "whatsapp-history", id],
    queryFn: ({ signal }) => bffGet<{ data: ProjectMessage[] }>(windowPath(id) + "/messages", signal),
    refetchInterval: (query) => (query.state.data?.data.some((message) => message.active) ? poll : false),
  });

export const detailOptions = (id: string) =>
  queryOptions({
    queryKey: [...projectKeys.all, "project-message", id],
    queryFn: ({ signal }) => bffGet<ProjectMessageDetail>(messagePath(id), signal),
    refetchInterval: (query) => (query.state.data?.active ? poll : false),
  });

export const sendMessage = (projectId: string, body: ProjectMessageCreate, idempotencyKey: string) =>
  bffPost<ProjectMessage>(windowPath(projectId), body, { idempotencyKey });

export const stopMessage = (id: string) => bffPost<ProjectMessageDetail>(messagePath(id) + "/cancel");

export type Draft = {
  key: string;
  kind: ProjectMessage["kind"];
  previous?: ProjectMessageDetail;
};

export function failedDonors(message: ProjectMessageDetail) {
  return message.recipients.filter((row) => row.status === "failed").map((row) => row.donorId);
}

export function fileLabel(files: Pick<ProjectMessage["files"][number], "kind">[]) {
  if (files.length === 1)
    return files[0]?.kind === "image" ? "1 photo" : files[0]?.kind === "video" ? "1 video" : "1 removed file";
  return files.length + " photos and videos";
}

export function donorLabel(count: number) {
  return count + (count === 1 ? " donor" : " donors");
}

export function otherDonors(n: number) {
  return (
    n +
    (n === 1 ? " more donor was" : " more donors were") +
    " added by other staff. A manager can message them."
  );
}
