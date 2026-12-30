// Where published map files are kept: a folder, or a storage bucket. publish.ts decides what goes where.
import { execFile } from "node:child_process";
import { access, copyFile, mkdir, mkdtemp, rename, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { promisify } from "node:util";

import { sha256Of } from "./area-file.ts";

export interface Shelf {
  readonly has: (name: string) => Promise<boolean>;
  /** Both of these swap a file in whole. Nobody can ever read half of one. */
  readonly put: (file: string, name: string) => Promise<void>;
  readonly copy: (from: string, to: string) => Promise<void>;
  /** The SHA-256 of what is really kept there, read back in full. */
  readonly hash: (name: string) => Promise<string>;
}

export function folderShelf(folder: string): Shelf {
  const at = (name: string) => join(folder, name);
  async function put(file: string, name: string): Promise<void> {
    await mkdir(dirname(at(name)), { recursive: true });
    const unfinished = `${at(name)}.unfinished`;
    await copyFile(file, unfinished);
    await rename(unfinished, at(name));
  }
  return {
    has: (name) =>
      access(at(name)).then(
        () => true,
        (error: unknown) => {
          if (isMissing(error)) return false;
          throw error;
        },
      ),
    put,
    copy: (from, to) => put(at(from), to),
    hash: (name) => sha256Of(at(name)),
  };
}

type RunAws = (...args: string[]) => Promise<unknown>;
const runAws: RunAws = (...args) => promisify(execFile)("aws", args);

/** `address` is `s3://<bucket>`. A bucket shows a new file only once all of it has arrived. */
export function bucketShelf(address: string, aws: RunAws = runAws): Shelf {
  const bucket = address.replace(/^s3:\/\/|\/+$/g, "");
  const at = (name: string) => `s3://${bucket}/${name}`;
  const send = async (from: string, to: string) => {
    // Cloudflare's buckets don't have the labels the tool would copy along.
    await aws("s3", "cp", from, to, "--no-progress", "--copy-props", "none");
  };
  return {
    async has(name) {
      try {
        await aws("s3api", "head-object", "--bucket", bucket, "--key", name);
        return true;
      } catch (error) {
        // Only this means there is no file. A wrong key or a lost connection must not look like that.
        if (error instanceof Error && /\(404\)/.test(error.message)) return false;
        throw error;
      }
    },
    put: (file, name) => send(file, at(name)),
    copy: (from, to) => send(at(from), at(to)),
    async hash(name) {
      const folder = await mkdtemp(join(tmpdir(), "map-check-"));
      try {
        const copy = join(folder, "copy");
        await send(at(name), copy);
        return await sha256Of(copy);
      } finally {
        await rm(folder, { recursive: true });
      }
    },
  };
}

function isMissing(error: unknown): boolean {
  return error instanceof Error && "code" in error && error.code === "ENOENT";
}
