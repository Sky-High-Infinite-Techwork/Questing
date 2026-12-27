// Starts an empty Postgres 16 of our own in a temporary folder, and removes it at the end.
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { chownSync, existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { freePort, waitUntil } from "./wait.ts";

/** Homebrew's folder on the Mac, then the one on Debian and Ubuntu. */
const folders = ["/opt/homebrew/opt/postgresql@16/bin", "/usr/lib/postgresql/16/bin"];

export interface Postgres {
  readonly url: string;
  /** Safe to call twice. It never waits, so it also works while the program is ending. */
  stop(): void;
}

export async function startPostgres(): Promise<Postgres> {
  const programs = folders.find((folder) => existsSync(join(folder, "postgres")));
  if (!programs) throw new Error(`Postgres 16 is not installed. Looked in ${folders.join(", ")}.`);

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
    execFileSync(
      join(programs, "initdb"),
      ["-D", data, "-U", "questing", "--auth=trust", "--encoding=UTF8", "--locale=C", "--no-sync"],
      { ...user, cwd: folder, stdio: "pipe" },
    );
    const port = await freePort();
    // Only this machine can connect.
    const settings = ["-h", "127.0.0.1", "-p", String(port), "-k", folder, "-c", "fsync=off"];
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

/** Postgres refuses to run as root, as in a cloud session. Then it runs as the user it came with. */
function userForPostgres(): { uid: number; gid: number } | undefined {
  if (process.getuid?.() !== 0) return undefined;
  const [uid, gid] = ["-u", "-g"].map((flag) =>
    Number(spawnSync("id", [flag, "postgres"], { encoding: "utf8" }).stdout.trim() || Number.NaN),
  );
  if (!uid || !gid) throw new Error("Postgres can't run as root, and there is no postgres user.");
  return { uid, gid };
}
