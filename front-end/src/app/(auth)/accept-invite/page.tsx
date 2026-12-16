import type { Metadata } from "next";
import { AcceptInviteForm } from "@/features/auth/components/accept-invite-form";

export const metadata: Metadata = { title: "Accept invitation" };

export default async function AcceptInvitePage({
  searchParams,
}: {
  searchParams: Promise<{ token?: string | string[] }>;
}) {
  const { token } = await searchParams;
  const value = typeof token === "string" ? token : "";
  return <AcceptInviteForm key={value} token={value} />;
}
