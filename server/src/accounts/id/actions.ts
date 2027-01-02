// The ID check: opening the provider's page, and what its result does to the account.
import * as contracts from "@questing/shared/actions/accounts";

import type { PrismaClient } from "../../../prisma/generated/client.ts";
import { registerActions, type RegisteredActions } from "../../actions/handlers.ts";
import { holdName } from "../../content-check/names.ts";
import type { IdCheckResult, Services } from "../../services/slots.ts";
import { closeAccount } from "./close-account.ts";

interface Setup {
  readonly db: PrismaClient;
  readonly identity: Services["identity"];
  readonly clock: () => Date;
}

const signedOut = {
  ok: false,
  code: "not_signed_in",
  message: "Please sign in and try again.",
} as const;
const alreadyVerified = {
  ok: false,
  code: "already_verified",
  message: "Your ID is already verified.",
} as const;
const stillChecking = {
  ok: false,
  code: "still_checking",
  message: "Your ID is still being checked. Try again in a minute.",
} as const;
const under18 = {
  ok: false,
  code: "under_18",
  message:
    "Questing is for adults, 18 and older. We closed your account and deleted your details from it.",
} as const;
const providerUnavailable = {
  ok: false,
  code: "provider_unavailable",
  message: "We couldn’t reach the ID check. Try again.",
} as const;

export function createIdActions({ db, identity, clock }: Setup): RegisteredActions {
  /** Null when the provider can't be reached. */
  async function askProvider<T>(ask: () => Promise<T>): Promise<T | null> {
    try {
      return await ask();
    } catch {
      // The reason can hold personal details, so it stays out of the log.
      console.error("The ID provider did not answer");
      return null;
    }
  }

  /**
   * How the person's newest check stands. Passing is saved, and being under 18 closes the account,
   * before it answers. Null when the provider can't be reached.
   */
  async function settle(profile: {
    accountId: string;
    phone: string;
  }): Promise<IdCheckResult | "not_started" | null> {
    const { accountId } = profile;
    const answer = await askProvider(async () => ({
      newest: await identity.newestCheck(accountId),
    }));
    if (!answer) return null;
    if (!answer.newest) return "not_started";
    const { check, result } = answer.newest;
    if (result === "passed") {
      // Only the first time counts, so asking again never moves the date.
      await db.profile.updateMany({
        where: { accountId, idVerifiedAt: null },
        data: { idVerifiedAt: clock(), idProvider: check.provider, idProviderRef: check.id },
      });
    }
    if (result === "under_18") {
      await closeAccount(db, accountId, clock());
      // The account closes even if this fails. The id then says whose photos to delete by hand.
      await identity.forget(accountId).catch(() => {
        console.error("The ID provider did not delete the checks of a closed account", accountId);
      });
    }
    return result;
  }

  const findProfile = (accountId: string) => db.profile.findUnique({ where: { accountId } });

  return registerActions(contracts, {
    startIdCheck: {
      who: "signed_in",
      kind: "safe",
      run: async (_input, { accountId }) => {
        const profile = await findProfile(accountId);
        if (!profile) return signedOut;
        if (profile.idVerifiedAt) return alreadyVerified;
        const held = await holdName(db, profile);
        if (held) return held;

        const standing = await settle(profile);
        if (!standing) return providerUnavailable;
        if (standing === "passed") return alreadyVerified;
        if (standing === "still_checking") return stillChecking;
        if (standing === "under_18") return under18;

        const opened = await askProvider(() => identity.openPage(accountId));
        if (!opened) return providerUnavailable;
        const { check, pageUrl } = opened;
        // Saved before the page is handed over, so a started check is always on record.
        const saved = await db.profile.updateMany({
          where: { accountId, idVerifiedAt: null },
          data: { idProvider: check.provider, idProviderRef: check.id },
        });
        // Another request can pass the check or close the account at this same moment.
        if (saved.count === 0) return (await findProfile(accountId)) ? alreadyVerified : signedOut;
        return { ok: true, data: { checkUrl: pageUrl } };
      },
    },
    finishIdCheck: {
      who: "signed_in",
      kind: "safe",
      run: async (_input, { accountId }) => {
        const profile = await findProfile(accountId);
        if (!profile) return signedOut;
        if (profile.idVerifiedAt) return verified(profile.idVerifiedAt);

        switch (await settle(profile)) {
          case "not_started":
            return {
              ok: false,
              code: "not_started",
              message: "You haven’t started your ID check yet.",
            };
          case "passed": {
            const verifiedAt = (await findProfile(accountId))?.idVerifiedAt;
            return verifiedAt ? verified(verifiedAt) : signedOut;
          }
          case "still_checking":
            return stillChecking;
          case "photos_missing":
            return {
              ok: false,
              code: "photos_missing",
              message: "We don’t have your photos yet. Open the ID check and send them.",
            };
          case "under_18":
            return under18;
          case "check_failed":
            return {
              ok: false,
              code: "check_failed",
              message: "We couldn’t verify your ID. Try again with clear photos.",
            };
          case null:
            return providerUnavailable;
        }
      },
    },
  });
}

function verified(at: Date) {
  return { ok: true, data: { verifiedAt: at.toISOString() } } as const;
}
