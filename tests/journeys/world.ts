// Everything one journey needs: an empty database, the real migrations, the made-up people, and the
// real built server. It always starts its own database, so it can never touch another one.
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { connectDatabase } from "../../server/prisma/client.ts";
import { anyPort, doFirstWork, whenAnswering } from "./built-server.ts";
import { startPostgres } from "./postgres.ts";
import { relayPort } from "./relay.ts";
import { seedWorld } from "./seed/world.ts";

const server = fileURLToPath(new URL("../../server/", import.meta.url));
// The server's own copies of its tools, run directly so stopping them leaves nothing behind.
const fromServer = createRequire(new URL("../../server/package.json", import.meta.url));
const next = fromServer.resolve("next/dist/bin/next");
const prisma = fromServer.resolve("prisma/build/index.js");
const laterClock = new URL("later-clock.ts", import.meta.url).href;

const stopSignals = ["SIGINT", "SIGTERM", "SIGHUP"] as const;

/** Made up for each run. The host's own key never reaches a journey. */
export const jobsKey = randomUUID();

export interface World {
  readonly serverUrl: string;
  readonly databaseUrl: string;
  /** Where the server's stand-in puts each text. There is no file until the first one. */
  readonly textsFile: string;
  /** The same for each email. */
  readonly emailsFile: string;
  /** What every server of this world has printed so far. */
  readonly serverLog: () => string;
  /**
   * Starts one more server on the same database, whose clock is this many days ahead, and gives back its
   * address. A phone's own clock can't be moved, so this is how time goes by. Send the phone to it with
   * `relay.passTo(url)`.
   */
  readonly serverLater: (days: number) => Promise<string>;
  readonly stop: () => void;
}

/**
 * The commit every part of a run must share: the one this code really is. The app is stamped with
 * QUESTING_COMMIT, so a setting that names another commit stops the run.
 */
export function commitUnderTest(): string {
  const git = ["rev-parse", "HEAD"];
  const commit = execFileSync("git", git, { cwd: server, encoding: "utf8" }).trim();
  const setting = process.env.QUESTING_COMMIT;
  if (setting && setting !== commit) {
    throw new Error(`QUESTING_COMMIT is ${setting}, but this code is ${commit}.`);
  }
  return commit;
}

/** Builds the server once, before any journey starts. */
export function buildServer(): void {
  execFileSync(process.execPath, [next, "build"], {
    cwd: server,
    env: cleanEnv(),
    stdio: "inherit",
  });
}

/** A test site, so it gets stand-ins for the outside services. The settings change how it starts. */
export async function startWorld(
  commit = commitUnderTest(),
  settings: Record<string, string> = {},
): Promise<World> {
  const postgres = await startPostgres();
  // Outside the folders a run keeps as proof, so no code or link is ever uploaded. Each world makes its
  // own folder that only this user can open, so nothing else can be at these names already.
  const sent = mkdtempSync(join(tmpdir(), "sent-"));
  const textsFile = join(sent, "texts.jsonl");
  const emailsFile = join(sent, "emails.jsonl");
  const running: ReturnType<typeof spawn>[] = [];
  const logs: (() => string)[] = [];
  const stop = () => {
    process.off("exit", stop);
    for (const signal of stopSignals) process.off(signal, endProgram);
    for (const child of running.splice(0)) child.kill("SIGKILL");
    postgres.stop();
    rmSync(sent, { recursive: true, force: true });
  };
  process.on("exit", stop);
  // Being stopped, like with Ctrl+C, skips "exit" unless we ask for it.
  for (const signal of stopSignals) process.once(signal, endProgram);

  const startServer = async (name: string, more: Record<string, string>) => {
    const child = spawn(process.execPath, [next, "start", "--hostname", "127.0.0.1"], {
      cwd: server,
      env: cleanEnv({
        PORT: anyPort,
        DATABASE_URL: postgres.url,
        QUESTING_COMMIT: commit,
        QUESTING_JOBS_KEY: jobsKey,
        QUESTING_SITE: "test",
        // File links lead back through the relay, so losing the signal stops them too.
        QUESTING_PUBLIC_URL: `http://localhost:${String(relayPort)}`,
        QUESTING_TEXTS_FILE: textsFile,
        QUESTING_EMAILS_FILE: emailsFile,
        ...settings,
        ...more,
      }),
    });
    running.push(child);
    const { url, log } = await whenAnswering(name, child, "/build");
    logs.push(log);
    return url;
  };
  const serverLater = async (days: number) => {
    const url = await startServer("The later server", {
      PORT: anyPort,
      NODE_OPTIONS: `--import ${laterClock}`,
      DAYS_AHEAD: String(days),
    });
    await doFirstWork(url);
    return url;
  };

  try {
    migrate(postgres.url);
    const db = connectDatabase(postgres.url);
    try {
      await seedWorld(db);
    } finally {
      await db.$disconnect();
    }

    const serverUrl = await startServer("The server", {});
    console.info(`Journey world: server ${serverUrl}, database ${postgres.url}`);
    return {
      serverUrl,
      databaseUrl: postgres.url,
      textsFile,
      emailsFile,
      serverLog: () => logs.map((log) => log()).join("\n"),
      serverLater,
      stop,
    };
  } catch (error) {
    stop();
    throw error;
  }
}

function endProgram(): never {
  process.exit(1);
}

/** Runs every migration on the empty database. Prisma's message names the one that failed. */
function migrate(databaseUrl: string): void {
  const { status, stdout, stderr } = spawnSync(process.execPath, [prisma, "migrate", "deploy"], {
    cwd: server,
    env: cleanEnv({ DATABASE_URL: databaseUrl }),
    encoding: "utf8",
  });
  if (status !== 0) throw new Error(`A migration failed.\n${stdout}\n${stderr}`);
}

/** Only what a program needs to run, so no key or setting from this machine reaches the server. */
function cleanEnv(settings: Record<string, string> = {}): NodeJS.ProcessEnv {
  return {
    ...(process.env.PATH && { PATH: process.env.PATH }),
    ...(process.env.HOME && { HOME: process.env.HOME }),
    ...(process.env.TMPDIR && { TMPDIR: process.env.TMPDIR }),
    NODE_ENV: "production",
    NEXT_TELEMETRY_DISABLED: "1",
    CHECKPOINT_DISABLE: "1",
    ...settings,
  };
}
