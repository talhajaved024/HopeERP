// This route is public and local to the portal, even while the API is restarting.
export const dynamic = "force-dynamic";

export function GET() {
  return Response.json(
    { version: process.env.APP_VERSION?.trim() || "dev" },
    { headers: { "Cache-Control": "no-store" } },
  );
}
