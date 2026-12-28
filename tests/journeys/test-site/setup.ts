// Runs the test site's own setup file, server/deploy/test/render.yaml, the way its host does.
import { spawn, spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { fileURLToPath } from "node:url";

import { parse } from "yaml";

import { freePort, waitUntil } from "../wait.ts";

const repo = fileURLToPath(new URL("../../../", import.meta.url));
const setupFile = join(repo, "server/deploy/test/render.yaml");

interface Service {
  readonly branch: string;
  readonly buildFilter: { readonly paths: readonly string[] };
  readonly buildCommand: string;
  readonly startCommand: string;
  readonly healthCheckPath: string;
  readonly envVars: readonly { readonly key: string; readonly value?: string }[];
}

interface Answer {
  readonly ok: boolean;
  readonly log: string;
}

export type Settings = Readonly<Record<string, string>>;

/** The one service in the setup file. */
export function readSetup(): Service {
  const { services } = parse(readFileSync(setupFile, "utf8")) as { services: Service[] };
  const [service] = services;
  if (!service) throw new Error("render.yaml has no service.");
  return service;
}

/** The settings from the file, and what the host and Skyy add to them. */
export function hostSettings(databaseUrl: string, changes: Settings = {}): Settings {
  const fromFile = readSetup().envVars.flatMap(({ key, value }) => (value ? [[key, value]] : []));
  return {
    ...(Object.fromEntries(fromFile) as Settings),
    PATH: process.env.PATH ?? "",
    HOME: process.env.HOME ?? "",
    CHECKPOINT_DISABLE: "1",
    DATABASE_URL: databaseUrl,
    TEST_INBOX_PASSWORD: "a-made-up-password",
    RENDER_GIT_COMMIT: "3f786850e387550fdab836ed7e6dc881de23001b",
    RENDER_EXTERNAL_URL: "https://questing-test.example",
    ...changes,
  };
}

/**
 * Runs the build command. The install and the build are stood in for, because the journeys already did
 * both once and a second build would replace files other journeys are using. `buildWorks` says how the
 * build ends. Everything after it is real.
 */
export function deploy(settings: Settings, { buildWorks = true } = {}): Answer {
  const folder = mkdtempSync(join(tmpdir(), "test-site-"));
  const npm = spawnSync("which", ["npm"], { encoding: "utf8" }).stdout.trim();
  const standIn = `#!/bin/sh
case "$*" in
  "ci "*) echo "stand-in: installed" ;;
  "run build "*) echo "stand-in: built"; exit ${buildWorks ? "0" : "1"} ;;
  *) exec "${npm}" "$@" ;;
esac
`;
  try {
    writeFileSync(join(folder, "npm"), standIn, { mode: 0o755 });
    const { status, stdout, stderr } = spawnSync("sh", ["-c", readSetup().buildCommand], {
      cwd: repo,
      env: { ...settings, PATH: `${folder}${delimiter}${settings.PATH ?? ""}` },
      encoding: "utf8",
    });
    return { ok: status === 0, log: stdout + stderr };
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
}

/**
 * Runs the start command until `visit` is done with the site. `visit` can also ask what the site has
 * printed. A site that refuses to start is an error.
 */
export async function withSite(
  settings: Settings,
  visit: (url: string, siteLog: () => string) => Promise<void>,
): Promise<void> {
  const port = String(await freePort());
  let log = "";
  // Its own process group, so stopping it also stops what it started.
  // Only this machine may reach it. Some locked-down machines hang on Next's default, every address.
  const command = `${readSetup().startCommand} --hostname 127.0.0.1`;
  const site = spawn("sh", ["-c", command], {
    cwd: repo,
    env: { ...settings, NODE_ENV: "production", PORT: port },
    detached: true,
  });
  for (const output of [site.stdout, site.stderr]) {
    output.on("data", (text: Buffer) => (log += text.toString()));
  }
  const stop = () => {
    if (site.pid !== undefined && site.exitCode === null) process.kill(-site.pid, "SIGKILL");
  };
  process.once("exit", stop);
  try {
    const url = `http://127.0.0.1:${port}`;
    await waitUntil("the test site to start", 60_000, async () => {
      if (site.exitCode !== null) throw new Error(`The test site stopped.\n${log}`);
      return fetch(url + readSetup().healthCheckPath).then(
        ({ ok }) => ok,
        () => false,
      );
    });
    await visit(url, () => log);
  } finally {
    process.off("exit", stop);
    stop();
  }
}
