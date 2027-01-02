// Every box a person can type in, and every photo they can send, must say how the check on words and
// photos treats it. A new one fails until someone decides. The rules are in Questing-Ops,
// 06-plans/disputes-and-admin/content-check.md, under "What goes through it".
import assert from "node:assert/strict";
import { readdirSync } from "node:fs";
import { test } from "node:test";

import { z } from "zod";

import type { Action } from "../action.ts";

/** Checked before it is saved, with checkContent. The part that joins it is beside each. */
const checked = [
  // P12
  "postQuest.quest.title",
  "postQuest.quest.description",
  "postQuest.quest.tools[].name",
  "editQuest.quest.title",
  "editQuest.quest.description",
  "editQuest.quest.tools[].name",
  "addExtraWork.description",
  // G1
  "hireAgain.quest.title",
  "hireAgain.quest.description",
  "hireAgain.quest.tools[].name",
  // C1
  "sendMessage.text",
  // L2
  "addProof.proof.fileId",
  "addProof.proof.note",
  "addMaterials.item.name",
  "addMaterials.item.photoFileId",
  "addMaterials.item.receiptFileId",
  // L3
  "sendFixPhoto.fileId",
  // H1 and H2
  "applyToQuest.note",
  "offerToHelp.note",
  "counterOffer.reason",
  // T2
  "updateProfile.headline",
  "updateProfile.bio",
  "addTool.name",
  // The early check itself
  "checkPhoto.fileId",
  "checkPhoto.words[].text",
];

/** Only our own word list, with checkOwnList. It never goes to an outside service. */
const ownList = [
  // D5
  "requestSignUpCode.firstName",
  "requestSignUpCode.lastName",
  "signUp.firstName",
  "signUp.lastName",
  // T2
  "updateProfile.firstName",
  "updateProfile.lastName",
  // P12
  "postQuest.quest.place.address",
  "postQuest.quest.place.town",
  "editQuest.quest.place.address",
  "editQuest.quest.place.town",
  // G1
  "hireAgain.quest.place.address",
  "hireAgain.quest.place.town",
];

/** Always accepted, and checked after. A no must never hold these. */
const checkedAfter = [
  // L3
  "askForFix.reason",
  "askForFix.note",
  "refuseFix.note",
  "refuseFix.photoFileId",
  // D1
  "reportProblem.whatHappened",
  "reportProblem.photoFileId",
  "addEvidence.note",
  "addEvidence.fileId",
  "appealDecision.reason",
  "appealDecision.photoFileId",
  // G2
  "answerVisit.answer.note",
  "blockVisitDate.change.note",
];

/** Not checked, and why. */
const notChecked: Readonly<Record<string, readonly string[]>> = {
  "the server takes only names on its own list, or one it already saved": [
    "finishOnboarding.jobTypes[]",
    "finishOnboarding.town",
    "updateProfile.jobTypes[]",
    "updateProfile.town",
    "postQuest.quest.jobType",
    "editQuest.quest.jobType",
    "hireAgain.quest.jobType",
    "removeTool.name",
    "setProvider.provider",
  ],
  "only the person sees it": [
    "downloadArea.name",
    "finishOnboarding.emergencyContact.name",
    "finishOnboarding.emergencyContact.relationship",
    "updateProfile.emergencyContact.name",
    "updateProfile.emergencyContact.relationship",
    "logIn.phoneModel",
    "signUp.phoneModel",
    "searchQuests.query",
    "searchQuests.filters.jobTypes[]",
    "setEmail.email",
  ],
  "only admins read it": [
    "appealClosing.words",
    "tellYourSide.words",
    "joinWaitlist.town",
    "askForAnotherLook.line",
    "askForAnotherLook.refused.fileId",
    "askForAnotherLook.refused.words[].text",
  ],
  "only admins write it": ["decideDispute.strikeReason", "decideDispute.decisionReason"],
  "written words with a rating are off, so the server refuses any": ["ratePerson.words"],
  "the app sends it, and nobody typed it": [
    "askForAnotherLook.refused.words[].field",
    "checkPhoto.words[].field",
    "confirmEmail.linkToken",
    "listMyPosts.cursor",
    "listReceipts.cursor",
    "openFile.fileId",
    "readContentLooks.cursor",
    "searchQuests.cursor",
    "setPush.pushToken",
    "signOut.endKey",
  ],
};

interface Part {
  readonly $ref?: string;
  readonly $defs?: Readonly<Record<string, Part>>;
  readonly type?: string;
  readonly enum?: unknown;
  readonly const?: unknown;
  readonly format?: string;
  readonly pattern?: string;
  readonly properties?: Readonly<Record<string, Part>>;
  readonly items?: Part;
  readonly additionalProperties?: Part | boolean;
  readonly anyOf?: readonly Part[];
  readonly oneOf?: readonly Part[];
  readonly allOf?: readonly Part[];
}

/** Where an input has free text, or the id of a file. An id, a date or a fixed choice isn't free text. */
function boxesIn(part: Part, path: string, shared: Part["$defs"]): string[] {
  const named = part.$ref === undefined ? undefined : part.$ref.split("/").at(-1);
  const found = named === undefined ? part : shared?.[named];
  assert.ok(found, `${path} has a shape this test can't read`);
  const isFixed = [found.enum, found.const, found.format, found.pattern].some(
    (rule) => rule !== undefined,
  );
  const isBox = found.type === "string" && (!isFixed || /fileid$/i.test(path));
  const rest = typeof found.additionalProperties === "object" ? found.additionalProperties : null;
  return [
    ...(isBox ? [path] : []),
    ...[...(found.anyOf ?? []), ...(found.oneOf ?? []), ...(found.allOf ?? [])].flatMap((each) =>
      boxesIn(each, path, shared),
    ),
    ...Object.entries(found.properties ?? {}).flatMap(([name, each]) =>
      boxesIn(each, `${path}.${name}`, shared),
    ),
    ...(found.items ? boxesIn(found.items, `${path}[]`, shared) : []),
    ...(rest ? boxesIn(rest, `${path}.*`, shared) : []),
  ];
}

function boxesOf(name: string, { input }: Action): string[] {
  const shape = z.toJSONSchema(input, { io: "input", unrepresentable: "any" }) as Part;
  return boxesIn(shape, name, shape.$defs);
}

test("every typed box and photo says how it is checked", async () => {
  const files = readdirSync(import.meta.dirname).filter(
    (file) => file.endsWith(".ts") && !file.endsWith(".test.ts"),
  );
  const found = new Set<string>();
  for (const file of files) {
    const contracts = (await import(`./${file}`)) as Record<string, Partial<Action>>;
    for (const [name, contract] of Object.entries(contracts)) {
      if (contract.input && contract.failures) {
        for (const box of boxesOf(name, contract as Action)) found.add(box);
      }
    }
  }
  const listed = [...checked, ...ownList, ...checkedAfter, ...Object.values(notChecked).flat()];
  assert.deepEqual(listed.sort(), [...found].sort());
});

test("a new box or photo is found, however deep it is", () => {
  const input = z.object({
    id: z.uuid(),
    kind: z.enum(["a", "b"]),
    photoFileId: z.uuid().nullable(),
    change: z.union([
      z.object({ note: z.string().max(5) }),
      z.object({ list: z.array(z.string()) }),
    ]),
  });
  assert.deepEqual(boxesOf("newAction", { input, output: z.object({}), failures: [] }), [
    "newAction.photoFileId",
    "newAction.change.note",
    "newAction.change.list[]",
  ]);
});
