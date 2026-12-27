// Says which commit this server was built from, so a check can prove the app and the server match.
export const dynamic = "force-dynamic";

export function GET(): Response {
  return Response.json(
    { commit: process.env.QUESTING_COMMIT || "unknown" },
    { headers: { "Cache-Control": "no-store" } },
  );
}
