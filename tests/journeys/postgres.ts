// Starts an empty Postgres 16 of our own in a temporary folder, and removes it at the end.
import { execFileSync, spawn, spawnSync } from "node:child_process";
import {
  chownSync,
  cpSync,
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
} from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";

import { freePort, waitUntil } from "./wait.ts";

/** Homebrew's folder on the Mac, then the one on Debian and Ubuntu. */
const installFolders = ["/opt/homebrew/opt/postgresql@16/bin", "/usr/lib/postgresql/16/bin"];

/** Copies from npm, for a machine with no Postgres 16. tests/package.json pins them. */
const npmCopies: Partial<Record<string, string>> = {
  "linux x64": "@embedded-postgres/linux-x64",
  "linux arm64": "@embedded-postgres/linux-arm64",
};

export interface Postgres {
  readonly url: string;
  /** Safe to call twice. It never waits, so it also works while the program is ending. */
  stop(): void;
}

export async function startPostgres(lookIn = installFolders): Promise<Postgres> {
  const installed = lookIn.find((folder) => existsSync(join(folder, "postgres")));
  const source = installed ?? findNpmCopy();
  const user = userForPostgres();
  const folder = mkdtempSync(join(tmpdir(), "journey-"));
  if (user) chownSync(folder, user.uid, user.gid);
  const data = join(folder, "data");
  let log = "";
  let server: ReturnType<typeof spawn> | undefined;
  const stop = () => {
    // SIGQUIT is Postgres's "stop now". Its files are deleted next, so nothing needs saving.
    server?.kill("SIGQUIT");
    server = undefined;
    rmSync(folder, { recursive: true, force: true, maxRetries: 20, retryDelay: 50 });
  };

  try {
    const programs = installed ?? copyPrograms(source, folder);
    execFileSync(
      join(programs, "initdb"),
      ["-D", data, "-U", "questing", "--auth=trust", "--encoding=UTF8", "--locale=C", "--no-sync"],
      { ...user, cwd: folder, stdio: "pipe" },
    );
    const port = await freePort();
    // Only this machine can connect. "-k" with nothing means no Unix socket, which some machines refuse.
    const settings = ["-h", "127.0.0.1", "-p", String(port), "-k", "", "-c", "fsync=off"];
    server = spawn(join(programs, "postgres"), ["-D", data, ...settings], {
      ...user,
      cwd: folder,
      stdio: ["ignore", "ignore", "pipe"],
    });
    server.stderr?.on("data", (text: Buffer) => (log += text.toString()));
    await waitUntil("Postgres to start", 30_000, () => {
      if (server?.exitCode !== null) throw new Error(`Postgres stopped.\n${log}`);
      return log.includes("database system is ready to accept connections");
    });
    return { url: `postgresql://questing@127.0.0.1:${String(port)}/postgres`, stop };
  } catch (error) {
    stop();
    throw error;
  }
}

/** The folder of the npm copy for this machine. Its error says what to do when there is none. */
export function findNpmCopy(machine = `${process.platform} ${process.arch}`): string {
  const name = npmCopies[machine];
  if (!name) {
    throw new Error(
      `Postgres 16 is not installed, and there is no npm copy for ${machine}. Install it: see tests/journeys/README.md.`,
    );
  }
  try {
    return join(dirname(createRequire(import.meta.url).resolve(name)), "../native");
  } catch (cause) {
    throw new Error(
      `Postgres 16 is not installed, and its npm copy ${name} is missing. Run "npm ci" again, with optional packages.`,
      { cause },
    );
  }
}

/**
 * Copies the programs next to the data. The user Postgres runs as may not be allowed into this repo's
 * folder, and npm leaves out the links between the libraries when install scripts are off.
 */
function copyPrograms(source: string, folder: string): string {
  console.info("Postgres 16 is not installed, so this run uses the copy from npm.");
  const copy = join(folder, "programs");
  cpSync(source, copy, { recursive: true, verbatimSymlinks: true });
  const links = JSON.parse(readFileSync(join(source, "pg-symlinks.json"), "utf8")) as {
    source: string;
    target: string;
  }[];
  for (const link of links) {
    const path = join(copy, "lib", basename(link.target));
    rmSync(path, { force: true });
    symlinkSync(basename(link.source), path);
  }
  return join(copy, "bin");
}

/**
 * Postgres refuses to run as root, as in a cloud session. Then it runs as the user it came with, or as
 * "nobody" on a machine where it was never installed.
 */
function userForPostgres(): { uid: number; gid: number } | undefined {
  if (process.getuid?.() !== 0) return undefined;
  for (const name of ["postgres", "nobody"]) {
    const [uid, gid] = ["-u", "-g"].map((flag) =>
      Number(spawnSync("id", [flag, name], { encoding: "utf8" }).stdout.trim() || Number.NaN),
    );
    if (uid && gid) return { uid, gid };
  }
  throw new Error("Postgres can't run as root, and there is no postgres or nobody user.");
}
