// A full Postgres for tests where two people act at the same moment. The usual test database runs
// everything on one connection, so real races cannot happen there.
import { execFileSync } from "node:child_process";
import { chownSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { connectDatabase } from "../server/prisma/client.ts";
import { migrationFiles, seed, withTestDatabase } from "./database.ts";

const installs = "/usr/lib/postgresql";

/** GitHub's machines have Postgres. A computer without it runs the same tests on the usual database. */
function findPrograms(): string | null {
  try {
    const newest = readdirSync(installs).sort((a, b) => Number(b) - Number(a))[0];
    if (newest !== undefined) return join(installs, newest, "bin");
  } catch (error) {
    if (process.env.CI) throw error;
  }
  return null;
}

export async function withRaceDatabase(
  run: (fixture: Awaited<ReturnType<typeof seed>>) => Promise<void>,
): Promise<void> {
  const programs = findPrograms();
  if (programs === null) return withTestDatabase(run);

  const folder = mkdtempSync(join(tmpdir(), "race-"));
  // Postgres refuses to run as root, so a root shell hands it to the postgres user.
  const uid = process.getuid?.() === 0 ? Number(execFileSync("id", ["-u", "postgres"])) : undefined;
  if (uid !== undefined) chownSync(folder, uid, -1);
  const call = (program: string, args: string[], input?: string) =>
    execFileSync(join(programs, program), args, {
      cwd: folder,
      input,
      stdio: [input === undefined ? "ignore" : "pipe", "ignore", "inherit"],
      ...(uid === undefined ? {} : { uid }),
    });

  const data = join(folder, "data");
  try {
    call("initdb", ["-D", data, "-U", "postgres", "-A", "trust", "-E", "UTF8", "--no-sync"]);
    // It listens only on a socket inside the folder, so test runs never fight over a port.
    const options = `-k ${folder} -c listen_addresses= -c fsync=off`;
    call("pg_ctl", ["-D", data, "-w", "-l", join(folder, "log"), "-o", options, "start"]);
    try {
      const sql = migrationFiles().map((file) => readFileSync(file, "utf8"));
      const strict = ["-h", folder, "-U", "postgres", "-q", "-v", "ON_ERROR_STOP=1"];
      call("psql", strict, sql.join("\n"));
      const db = connectDatabase(`postgresql://postgres@localhost/postgres?host=${folder}`);
      try {
        await run(await seed(db));
      } finally {
        await db.$disconnect();
      }
    } finally {
      call("pg_ctl", ["-D", data, "-w", "-m", "immediate", "stop"]);
    }
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
}
