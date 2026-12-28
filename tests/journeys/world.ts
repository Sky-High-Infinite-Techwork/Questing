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
import { startPostgres } from "./postgres.ts";
import { relayPort } from "./relay.ts";
import { seedWorld } from "./seed/world.ts";
import { freePort, waitUntil } from "./wait.ts";

const server = fileURLToPath(new URL("../../server/", import.meta.url));
// The server's own copies of its tools, run directly so stopping them leaves nothing behind.
const fromServer = createRequire(new URL("../../server/package.json", import.meta.url));
const next = fromServer.resolve("next/dist/bin/next");
const prisma = fromServer.resolve("prisma/build/index.js");

const stopSignals = ["SIGINT", "SIGTERM", "SIGHUP"] as const;

/** Made up for each run. The host's own key never reaches a journey. */
export const jobsKey = randomUUID();

export interface World {
  readonly serverUrl: string;
  readonly databaseUrl: string;
  /** Where the server's stand-in puts each text. There is no file until the first one. */
  readonly textsFile: string;
  /** What the server has printed so far. */
  readonly serverLog: () => string;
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
  // Outside the folders a run keeps as proof, so no code is ever uploaded.
  const texts = mkdtempSync(join(tmpdir(), "texts-"));
  const textsFile = join(texts, "texts.jsonl");
  let log = "";
  let running: ReturnType<typeof spawn> | undefined;
  const stop = () => {
    process.off("exit", stop);
    for (const signal of stopSignals) process.off(signal, endProgram);
    running?.kill("SIGKILL");
    running = undefined;
    postgres.stop();
    rmSync(texts, { recursive: true, force: true });
  };
  process.on("exit", stop);
  // Being stopped, like with Ctrl+C, skips "exit" unless we ask for it.
  for (const signal of stopSignals) process.once(signal, endProgram);

  try {
    migrate(postgres.url);
    const db = connectDatabase(postgres.url);
    try {
      await seedWorld(db);
    } finally {
      await db.$disconnect();
    }

    const port = await freePort();
    const child = spawn(
      process.execPath,
      [next, "start", "--hostname", "127.0.0.1", "--port", String(port)],
      {
        cwd: server,
        env: cleanEnv({
          DATABASE_URL: postgres.url,
          QUESTING_COMMIT: commit,
          QUESTING_JOBS_KEY: jobsKey,
          QUESTING_SITE: "test",
          // File links lead back through the relay, so losing the signal stops them too.
          QUESTING_PUBLIC_URL: `http://localhost:${String(relayPort)}`,
          QUESTING_TEXTS_FILE: textsFile,
          ...settings,
        }),
      },
    );
    running = child;
    for (const output of [child.stdout, child.stderr]) {
      output.on("data", (text: Buffer) => (log += text.toString()));
    }
    const serverUrl = `http://127.0.0.1:${String(port)}`;
    await waitUntil("the server to start", 60_000, async () => {
      if (child.exitCode !== null) throw new Error(`The server stopped.\n${log}`);
      return fetch(`${serverUrl}/build`).then(
        ({ ok }) => ok,
        () => false,
      );
    });
    console.info(`Journey world: server ${serverUrl}, database ${postgres.url}`);
    return { serverUrl, databaseUrl: postgres.url, textsFile, serverLog: () => log, stop };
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
