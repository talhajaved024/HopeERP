import { GridPageSkeleton } from "@/components/page-skeletons";

export default function Loading() {
  return <GridPageSkeleton actions={2} filters={4} columns={6} />;
}
