// The check on people's names. Only our own list reads a name, because real ones can look rude.
import type { Prisma, Profile } from "../../prisma/generated/client.ts";
import { markWords } from "./marks.ts";
import { checkOwnList } from "./own-list.ts";
import { rulesVersion } from "./rules.ts";

type Name = Pick<Profile, "firstName" | "lastName">;

// SIGN-OFF S17: the words for a name we can't use, and for one an admin is still looking at.
const nameNotAllowed = {
  ok: false,
  code: "name_not_allowed",
  message: "Waiting for sign-off",
} as const;
const nameBeingChecked = {
  ok: false,
  code: "name_being_checked",
  message: "Waiting for sign-off",
} as const;

const readName = ({ firstName, lastName }: Name) => checkOwnList("name", [firstName, lastName]);
const boxes = ({ firstName, lastName }: Name) => [
  { field: "firstName", text: firstName },
  { field: "lastName", text: lastName },
];

/** Null when the name may go on, which it also may after "This is my real name". */
export function refuseName(name: Name & { readonly nameIsReal?: boolean | undefined }) {
  return readName(name).answer === "no" && !name.nameIsReal ? nameNotAllowed : null;
}

/** Puts a new person's name on the admin list when it isn't plainly fine. Nobody waits for that. */
export async function listName(
  tx: Prisma.TransactionClient,
  {
    accountId,
    now,
    wordKey,
    ...name
  }: Name & {
    readonly accountId: string;
    readonly now: Date;
    readonly wordKey: string | undefined;
  },
): Promise<void> {
  const { answer, reason } = readName(name);
  if (answer === "fine") return;
  const words = boxes(name);
  await tx.contentCheck.create({
    data: {
      accountId,
      place: "name",
      words,
      // Without the key nobody is kept from signing up. The admin's yes then lasts as long as the words.
      wordMarks: wordKey ? words.map(({ text }) => markWords(text, wordKey)) : [],
      answer,
      reason,
      rulesVersion,
      createdAt: now,
      answeredAt: now,
      askedAt: answer === "no" ? now : null,
    },
  });
}

/** Nobody starts the ID check, and so nobody deals with others, under a name an admin has to settle. */
export async function holdName(
  tx: Prisma.TransactionClient,
  { accountId, ...name }: Name & { readonly accountId: string },
) {
  const newest = await tx.contentCheck.findFirst({
    where: { accountId, place: "name", words: { equals: boxes(name) } },
    orderBy: { createdAt: "desc" },
    select: { answer: true, letUp: true },
  });
  if (newest?.letUp === false) return nameNotAllowed;
  return newest?.answer === "no" && newest.letUp === null ? nameBeingChecked : null;
}
