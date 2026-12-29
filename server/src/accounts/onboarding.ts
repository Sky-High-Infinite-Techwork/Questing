// What a signed-in person does next: join the waitlist or finish onboarding, and load their account.
import * as contracts from "@questing/shared/actions/accounts";
import { isJobType } from "@questing/shared/job-types";
import { isServiceTown } from "@questing/shared/service-area";
import { accountStanding } from "@questing/shared/standing";

import type { PrismaClient } from "../../prisma/generated/client.ts";
import { registerActions, type RegisteredActions } from "../actions/handlers.ts";
import { refuse } from "../actions/refuse.ts";
import { inTransaction } from "../actions/repeat/request.ts";
import { takeTurn } from "./codes.ts";
import { readStanding } from "./standing/refuse-when-paused.ts";

export function createOnboardingActions(db: PrismaClient): RegisteredActions {
  /** Null when the account closed right after the server checked who is asking. */
  const findProfile = (accountId: string) => db.profile.findUnique({ where: { accountId } });

  return registerActions(contracts, {
    joinWaitlist: {
      who: "signed_in",
      kind: "safe",
      run: async ({ town }, { accountId }) => {
        const profile = await findProfile(accountId);
        if (!profile) return refuse("not_signed_in");
        const { phone } = profile;
        // In the number's turn, so an account closing at the same moment can't leave its number here.
        return takeTurn(db, phone, async (tx) => {
          const isStillOpen = (await tx.profile.count({ where: { accountId, phone } })) > 0;
          if (!isStillOpen) return refuse("not_signed_in");
          // The server refuses a closed account before any action runs. This one closed since then.
          if ((await readStanding(tx, accountId)) === accountStanding.enum.closed) {
            return refuse("account_closed");
          }
          await tx.waitlistEntry.upsert({
            where: { phone },
            create: { phone, town },
            update: { town },
          });
          return { ok: true, data: {} };
        });
      },
    },
    finishOnboarding: {
      who: "signed_in",
      kind: "safe",
      run: async (answers, { accountId }) => {
        const { town, travelRadiusMiles, findsWork, postsQuests, jobTypes } = answers;
        if (!isServiceTown(town)) {
          return {
            ok: false,
            code: "outside_area",
            message: "Questing isn’t open in that town yet. Go back and join the waitlist.",
          };
        }
        if (!jobTypes.every(isJobType)) {
          return {
            ok: false,
            code: "bad_input",
            message: "Something is missing or not right. Check it and try again.",
          };
        }
        const contact = answers.emergencyContact;
        const isSaved = await inTransaction(db, async (tx) => {
          const [profile] = await tx.profile.updateManyAndReturn({
            where: { accountId },
            data: {
              town,
              travelRadiusMiles,
              findsWork,
              postsQuests,
              jobTypes,
              emergencyName: contact?.name ?? null,
              emergencyPhone: contact?.phone ?? null,
              emergencyRelationship: contact?.relationship ?? null,
            },
          });
          if (!profile) return false;
          // Questing is open where they live, so there is nothing left to text them about.
          await tx.waitlistEntry.deleteMany({ where: { phone: profile.phone } });
          return true;
        });
        if (!isSaved) return refuse("not_signed_in");
        return { ok: true, data: { accountId } };
      },
    },
    loadMyAccount: {
      who: "signed_in",
      kind: "read",
      run: async (_input, { accountId }) => {
        const profile = await findProfile(accountId);
        if (!profile) return refuse("not_signed_in");
        const { firstName, town, findsWork, postsQuests, idVerifiedAt } = profile;
        const isIdVerified = idVerifiedAt !== null;
        return {
          ok: true,
          data: {
            accountId,
            firstName,
            town,
            findsWork,
            postsQuests,
            isIdVerified,
            standing: await readStanding(db, accountId),
          },
        };
      },
    },
  });
}
