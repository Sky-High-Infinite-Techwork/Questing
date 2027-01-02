// What the action route and the jobs route share. A request started by one can be finished by the other.
import { connectDatabase } from "../prisma/client.ts";
import { createAccountActions } from "../src/accounts/actions.ts";
import { createEmailActions } from "../src/accounts/contact/change-email.ts";
import { createEmailJobs } from "../src/accounts/contact/email-notices.ts";
import { createNumberActions, createNumberJobs } from "../src/accounts/contact/change-number.ts";
import { createPhoneActions } from "../src/accounts/contact/signed-in-phones.ts";
import { createSignOutActions } from "../src/accounts/end-key/sign-out.ts";
import { createIdActions } from "../src/accounts/id/actions.ts";
import { createOnboardingActions } from "../src/accounts/onboarding.ts";
import { createStandingActions } from "../src/accounts/standing/actions.ts";
import type { EndOpenPosts } from "../src/accounts/standing/change-standing.ts";
import { refuseWhenPaused } from "../src/accounts/standing/refuse-when-paused.ts";
import type { RegisteredActions } from "../src/actions/handlers.ts";
import { repeatActions } from "../src/actions/repeat/take-back.ts";
import { contentCheckActions } from "../src/content-check/actions.ts";
import { fileActions, type FileSetup } from "../src/files/files.ts";
import { flagActions } from "../src/flags/load-flags.ts";
import { readFlags } from "../src/flags/read-flags.ts";
import { createPostingActions } from "../src/posting/actions.ts";
import { createPostEndings } from "../src/posting/end.ts";
import { chooseEmail } from "../src/services/email/email.ts";
import { limitTime } from "../src/services/email/time-limit.ts";
import { standInFiles } from "../src/services/files/stand-in.ts";
import { chooseModeration } from "../src/services/moderation/moderation.ts";
import { chooseTexts } from "../src/services/sms/texts.ts";
import { deliverToInbox } from "./test-inbox/inbox.ts";

// Connects on the first question it is asked, so the build and the tests need no database.
export const db = connectDatabase(process.env.DATABASE_URL ?? "");

/** Pass these to a section's actions, so they refuse a feature that is off. */
const flags = readFlags(process.env.QUESTING_FLAGS);

export const clock = () => new Date();

/** The test site uses stand-ins for outside services. */
export const isTestSite = process.env.QUESTING_SITE === "test";

const publicUrl = process.env.QUESTING_PUBLIC_URL;

export const files: FileSetup = {
  db,
  clock,
  store: isTestSite && publicUrl ? standInFiles({ db, clock, publicUrl }) : undefined,
};

// Only a test server gets the stand-in. Any other refuses every code with "We couldn't text you".
const sms = chooseTexts(process.env, deliverToInbox(process.env, db));
/** The only one on this server, because the stand-in remembers which emails it sent. */
const email = limitTime(chooseEmail(process.env));
// The real ID provider replaces this. Until then every check gets "We couldn't reach the ID check".
const noIdProvider = () => Promise.reject(new Error("There is no ID provider yet"));
const identity = { openPage: noIdProvider, newestCheck: noIdProvider, forget: noIdProvider };

/** For every section that saves words or photos other people see. They check them with checkContent. */
const contentCheck = { ...files, moderation: chooseModeration(process.env) };

/** Without it, no account can be closed. If it ever changes, closed numbers can sign up again. */
export const numberKey = process.env.QUESTING_NUMBER_KEY;

const notBuiltYet = () => Promise.resolve();

/** Hiring and search each put their own step in place of the empty one. */
const postEndings = createPostEndings({
  db,
  clock,
  endHiring: notBuiltYet,
  savedAfterChange: notBuiltYet,
});
export const postingJobs = postEndings.jobs;
export const endOpenPosts: EndOpenPosts = postEndings.endOpenPosts;

/** Tells a person that their number or email changed, and clears old ones away. */
export const contactJobs = {
  ...createNumberJobs({ db, sms, clock }),
  ...createEmailJobs({ db, email, clock }),
};

/** Each section adds its registered actions here. */
export const actions: RegisteredActions = {
  ...repeatActions(db),
  ...flagActions(flags),
  ...createAccountActions({ db, sms, clock, numberKey }),
  ...createNumberActions({ db, sms, clock, numberKey }),
  ...createEmailActions({ db, email, clock, publicUrl }),
  ...createPhoneActions({ db, clock }),
  ...createSignOutActions(db),
  ...createOnboardingActions(db),
  ...createStandingActions(db),
  ...createIdActions({ db, identity, clock }),
  ...createPostingActions({ db, clock, flags, refuseWhenPaused }),
  ...contentCheckActions(contentCheck),
  // Each section that has files adds its rule for who may open them.
  ...fileActions({ ...files, openRules: [] }),
};
