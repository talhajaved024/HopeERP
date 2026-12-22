"use client";

import dynamic from "next/dynamic";
import { submissionProofFilePath, type DonationSubmission } from "@hope/shared";
import { Skeleton } from "@/components/ui/skeleton";

const ProofFile = dynamic(
  () => import("@/features/payment-proofs/proof-viewer").then((m) => m.ProofFile),
  {
    ssr: false,
    loading: () => <Skeleton role="status" aria-label="Loading payment proof" className="h-64" />,
  },
);

export function SubmissionProof({ submission }: { submission: DonationSubmission }) {
  return (
    <ProofFile
      key={submission.id}
      kind={submission.proofKind}
      path={submissionProofFilePath(submission.id)}
    />
  );
}
