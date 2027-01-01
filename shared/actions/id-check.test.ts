// Checks which actions can be refused for a missing ID check. Every action must be on one list here,
// so a new one fails until someone decides. The rule is in Questing-Ops, 04-backend/accounts.md,
// under "Without an ID check".
import assert from "node:assert/strict";
import { readdirSync } from "node:fs";
import { test } from "node:test";

import type { Action } from "../action.ts";

const needsIdCheck = [
  "applyToQuest",
  "counterOffer",
  "hireAgain",
  "markOnMyWay",
  "offerToHelp",
  "postQuest",
  "reportProblem",
  "setBlocked",
  "setFavorite",
  "setUpPayouts",
  "startBackgroundCheck",
  "startQuest",
];

/** An emergency must always get through, so these may never move to the list above. */
const safety = [
  "checkIn",
  "endAlert",
  "loadSafety",
  "reportAccident",
  "sendSilentPanic",
  "sendTripPlace",
  "startTripShare",
  "stopTripShare",
];

const openToAnyone = [
  // Signing up, signing in and your own account.
  "appealClosing",
  "changeNumber",
  "confirmEmail",
  "deleteAccount",
  "finishIdCheck",
  "finishOnboarding",
  "joinWaitlist",
  "loadFlags",
  "loadMyAccount",
  "loadMyNumberAndEmail",
  "loadMyPhones",
  "loadMyStanding",
  "logIn",
  "removeEmail",
  "requestDataExport",
  "requestLogInCode",
  "requestNumberCode",
  "requestSignUpCode",
  "setEmail",
  "signOut",
  "signOutPhone",
  "signUp",
  "startIdCheck",
  "tellYourSide",
  // Your own profile, settings, files and maps.
  "addTool",
  "agreeToCheck",
  "askForAnotherLook",
  "checkPhoto",
  "deleteArea",
  "downloadArea",
  "markNotificationsSeen",
  "openFile",
  "removeTool",
  "setPayoutSpeed",
  "setPush",
  "setShowcase",
  "startUpload",
  "takeBack",
  "updateProfile",
  // Looking at quests.
  "loadQuest",
  "saveQuest",
  "searchQuests",
  "unsaveQuest",
];

/** These only work on something that already took a checked ID to make, like a post or a hire. */
const checkedEarlier = [
  "addEvidence",
  "addExtraWork",
  "addMaterials",
  "addProof",
  "answerExtraWork",
  "answerMaterials",
  "answerVisit",
  "appealDecision",
  "askForFix",
  "blockVisitDate",
  "cancelQuest",
  "changeClock",
  "confirmAndPay",
  "declineOffer",
  "editQuest",
  "emailReceipt",
  "endRegular",
  "hire",
  "listMyPosts",
  "listOffers",
  "listReceipts",
  "loadMyPost",
  "makeRegular",
  "markDone",
  "ratePerson",
  "refuseFix",
  "releaseClaim",
  "renewHold",
  "sendEta",
  "sendFixPhoto",
  "sendMessage",
  "skipVisit",
  "tipWorker",
  "withdrawOffer",
];

const teamOnly = [
  "askForEvidence",
  "decideContentLook",
  "decideDispute",
  "readContentLooks",
  "readStateRule",
  "setProvider",
  "setStateRule",
];

const needsNoIdCheck = [...safety, ...openToAnyone, ...checkedEarlier, ...teamOnly];

async function actionFailures() {
  const failures = new Map<string, readonly string[]>();
  for (const file of readdirSync(import.meta.dirname)) {
    if (file.endsWith(".test.ts")) continue;
    const contracts = (await import(`./${file}`)) as Record<string, Partial<Action>>;
    for (const [name, action] of Object.entries(contracts)) {
      if (action.failures !== undefined) failures.set(name, action.failures);
    }
  }
  return failures;
}

test("every action is on one ID check list, so a new one can't be missed", async () => {
  const names = [...(await actionFailures()).keys()];
  assert.deepEqual([...needsIdCheck, ...needsNoIdCheck].sort(), names.sort());
});

test("only the actions that need a checked ID can answer id_not_verified", async () => {
  const refusing = [...(await actionFailures())]
    .filter(([, failures]) => failures.includes("id_not_verified"))
    .map(([name]) => name);
  assert.deepEqual(refusing.sort(), needsIdCheck);
});
