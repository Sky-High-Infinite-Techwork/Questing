// The map the app draws: its tiles, letters and icons.
import { createMapAnswers } from "../../../maps/answer-map.ts";
import { readMapSetting } from "../../../maps/map-setting.ts";

export const dynamic = "force-dynamic";

const answerMap = createMapAnswers(
  readMapSetting(process.env.QUESTING_MAP_SOURCE),
  process.env.QUESTING_PUBLIC_URL,
);

export async function GET(
  request: Request,
  { params }: { params: Promise<{ path: string[] }> },
): Promise<Response> {
  return answerMap(request, (await params).path.join("/"));
}
