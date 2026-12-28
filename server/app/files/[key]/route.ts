// The stand-in store's own address, for its private links. On the live site there is nothing here.
import { answerFileLink } from "../../../src/services/files/stand-in.ts";
import { clock, db, isTestSite } from "../../setup.ts";

async function answer(
  request: Request,
  { params }: { params: Promise<{ key: string }> },
): Promise<Response> {
  if (!isTestSite) return new Response(null, { status: 404 });
  return answerFileLink(request, (await params).key, { db, clock });
}

export { answer as GET, answer as PUT };
