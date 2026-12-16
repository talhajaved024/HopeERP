import { GridPageSkeleton } from "@/components/page-skeletons";

export default function Loading() {
  return <GridPageSkeleton actions={2} filters={3} columns={7} />;
}
