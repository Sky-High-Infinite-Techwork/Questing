// Decides if a server may start with the settings it was given. A mix-up between the test site and the
// live one stops it here, before it can touch a database or answer anyone.
export type Settings = Readonly<Record<string, string | undefined>>;

/** The services with only a stand-in so far. The part that adds a real one takes it off this list. */
const withoutRealService = ["payments", "texts", "notifications", "ID checks"];

/** Payment keys and others like them say so themselves, for example "sk_live_" at the start. */
const liveKey = /(?<![a-z])[a-z]{2,}_live_/i;

const shortestInboxPassword = 16;

/** Stops with a plain reason when this server must not start. Reasons name a setting, never its value. */
export function checkSite(settings: Settings): void {
  const site = settings.QUESTING_SITE;
  if (!site) {
    if (settings.NODE_ENV === "production") {
      throw new Error("Set QUESTING_SITE to test or live. A built server never guesses.");
    }
    return;
  }
  if (site === "live") {
    if (withoutRealService.length === 0) return;
    throw new Error(
      `The live site can't start yet. There is no real service for: ${withoutRealService.join(", ")}.`,
    );
  }
  if (site !== "test") throw new Error("QUESTING_SITE must be exactly test or live.");
  checkTestSettings(settings);
}

/** For the steps that change the test site's database, so they can never run on another one. */
export function checkTestSite(settings: Settings): { databaseUrl: string; round: string } {
  if (settings.QUESTING_SITE !== "test") {
    throw new Error("Set QUESTING_SITE=test. This is only for a test site.");
  }
  checkTestSettings(settings);
  if (!settings.TEST_INBOX_PASSWORD) throw new Error("Set TEST_INBOX_PASSWORD.");
  if (!settings.TEST_DATA_ROUND) throw new Error("Set TEST_DATA_ROUND, for example to 1.");
  return { databaseUrl: checkDatabaseUrl(settings.DATABASE_URL), round: settings.TEST_DATA_ROUND };
}

/** The inbox page's password. There is none, and so no page, on any site but a test one. */
export function inboxPassword(settings: Settings): string | undefined {
  return settings.QUESTING_SITE === "test" ? settings.TEST_INBOX_PASSWORD || undefined : undefined;
}

function checkTestSettings(settings: Settings): void {
  const live = Object.keys(settings).find((name) => liveKey.test(settings[name] ?? ""));
  if (live) throw new Error(`${live} holds a live key. A test site must never have one.`);

  const password = settings.TEST_INBOX_PASSWORD;
  if (password && password.length < shortestInboxPassword) {
    throw new Error(
      `TEST_INBOX_PASSWORD is too short. Use ${String(shortestInboxPassword)} characters or more.`,
    );
  }
}

/** Migrations hold a lock that Neon's pooled address would lose, so they need the direct one. */
function checkDatabaseUrl(url: string | undefined): string {
  if (!url || !URL.canParse(url)) {
    throw new Error("Set DATABASE_URL to the whole connection string from the database host.");
  }
  if (new URL(url).hostname.includes("-pooler")) {
    throw new Error(
      'DATABASE_URL is the pooled address. Turn "Connection pooling" off, then copy it again.',
    );
  }
  return url;
}
