import { GridPageSkeleton } from "@/components/page-skeletons";

export default function Loading() {
  return <GridPageSkeleton actions={0} filters={4} columns={5} rows={10} />;
}
