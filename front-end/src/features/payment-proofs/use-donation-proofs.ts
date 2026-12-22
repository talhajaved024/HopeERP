import { useQuery } from "@tanstack/react-query";
import { donationProofsPath, type DonationProofList } from "@hope/shared";
import { donationKeys } from "@/features/donations/api";
import { bffGet } from "@/lib/bff-client";

export function useDonationProofs(id: string) {
  return useQuery({
    queryKey: donationKeys.proofs(id),
    queryFn: ({ signal }) => bffGet<DonationProofList>(donationProofsPath(id), signal),
  });
}
