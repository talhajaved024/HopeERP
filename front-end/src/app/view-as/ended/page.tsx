import { UpdateBanner } from "@/components/app-update";

export default function EndedPage() {
  return (
    <>
      <UpdateBanner />
      <main className="mx-auto max-w-lg p-8">
        <h1 className="text-xl font-semibold">Impersonation ended</h1>
        <p className="mt-2">You can close this tab and continue in your original admin tab.</p>
      </main>
    </>
  );
}
