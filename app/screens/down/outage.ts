import { moment } from "@questing/shared/fields";
import { z } from "zod";

const notice = z.object({ endsAt: moment });

/**
 * Use the phone's internet state separately from the server probe.
 * The caller supplies a bounded read of the current notice from independent storage.
 * Never retry a mutation here. The existing outbox owns all pending work.
 */
export async function outage(
  connection: { online: boolean | undefined; answered: boolean },
  readNotice: () => Promise<unknown>,
  now: number,
) {
  if (connection.online !== true || connection.answered) return null;

  try {
    const active = notice.safeParse(await readNotice());
    if (active.success && Date.parse(active.data.endsAt) > now) {
      return { at: "planned", endsAt: active.data.endsAt } as const;
    }
  } catch {
    // Losing the notice host too must not hide the outage.
  }
  return { at: "down" } as const;
}
