import type { Metadata } from "next";
import { MfaFlow } from "@/features/auth/components/mfa-flow";
import { sanitizeNext } from "@/lib/safe-next";

export const metadata: Metadata = { title: "Two-step verification" };

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

export default async function MfaPage({ searchParams }: { searchParams: SearchParams }) {
  const params = await searchParams;
  const next = sanitizeNext(typeof params.next === "string" ? params.next : null);

  return (
    <>
      <h1 className="font-display text-xl font-semibold tracking-tight">Two-step verification</h1>
      <p className="mt-1 mb-6 text-sm text-muted">One more step to keep donor records safe.</p>
      <MfaFlow next={next} />
    </>
  );
}
