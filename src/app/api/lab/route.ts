import { getLabData } from "@/lib/lab";

export const dynamic = "force-dynamic";

/**
 * What the 3D lab draws (posts, projects, datasets), read live from D1 so
 * anything published in /admin shows up in the scene on the next visit.
 * Fetched by the client after first paint, which keeps static /data pages static.
 */
export async function GET(): Promise<Response> {
  const data = await getLabData();
  return Response.json(data, { headers: { "Cache-Control": "no-store" } });
}
