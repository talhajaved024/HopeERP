import type { DonationSubmission, SubmissionListQuery } from "@hope/shared";
import { GRID_PAGE_SIZE } from "@/lib/page-cursor";
import { toQueryString } from "@/lib/utils";

type Filter = SubmissionListQuery["status"];
const root = "/donation-submissions";
export const submissionKeys = {
  link: ["donation-form-link"] as const,
  all: ["donation-submissions"] as const,
  lists: () => [...submissionKeys.all, "list"] as const,
  list: (status: Filter) => [...submissionKeys.lists(), status] as const,
  page: (status: Filter, cursor: string | null) =>
    [...submissionKeys.list(status), cursor] as const,
  detail: (id: string) => [...submissionKeys.all, "detail", id] as const,
};
export const submissionPath = {
  link: "/donation-form-link",
  page: (status: Filter, cursor: string | null) =>
    root + toQueryString({ status, cursor, limit: GRID_PAGE_SIZE }),
  detail: (id: string) => root + "/" + encodeURIComponent(id),
};
export function donorName(s: DonationSubmission) {
  return (
    s.donor.fullName ??
    s.matches[0]?.fullName ??
    s.recorded?.donorName ??
    s.donor.phone ??
    (s.channel === "portal" ? "Donor portal" : "Donor")
  );
}
