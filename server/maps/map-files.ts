// Where the map's files are: a folder on this computer, or a storage bucket behind an https address.
import type { Source } from "pmtiles";
import { open, readFile } from "node:fs/promises";
import { join } from "node:path";
import { EtagMismatch } from "pmtiles";

import type { MapPlace } from "./map-setting.ts";

/** Storage that hasn't answered by then counts as down. */
const longestWaitMs = 10_000;

export interface MapFiles {
  /** A whole file, or nothing when there is no such file. */
  readonly read: (name: string) => Promise<Uint8Array<ArrayBuffer> | undefined>;
  /** Part of a file. The `version` changes whenever the file does. */
  readonly readPart: (name: string, offset: number, length: number) => Promise<FilePart>;
}

interface FilePart {
  readonly data: ArrayBuffer;
  readonly version: string;
}

export function openMapFiles(place: MapPlace): MapFiles {
  return "folder" in place ? folderFiles(place.folder) : webFiles(place.address);
}

export function folderFiles(folder: string): MapFiles {
  return {
    async read(name) {
      try {
        return new Uint8Array(await readFile(join(folder, name)));
      } catch (error) {
        if (error instanceof Error && "code" in error && error.code === "ENOENT") return undefined;
        throw error;
      }
    },
    async readPart(name, offset, length) {
      const file = await open(join(folder, name));
      try {
        // Asked of the open file, so a new file put in its place can't be mixed up with this one.
        const { ino, size, mtimeNs } = await file.stat({ bigint: true });
        const bytes = new Uint8Array(length);
        const { bytesRead } = await file.read(bytes, 0, length, offset);
        return { data: bytes.buffer.slice(0, bytesRead), version: [ino, size, mtimeNs].join("-") };
      } finally {
        await file.close();
      }
    },
  };
}

function webFiles(address: string): MapFiles {
  const ask = (name: string, headers: Record<string, string> = {}) =>
    fetch(`${address.replace(/\/+$/, "")}/${name.split("/").map(encodeURIComponent).join("/")}`, {
      headers,
      cache: "no-store",
      signal: AbortSignal.timeout(longestWaitMs),
    });
  return {
    async read(name) {
      const answer = await ask(name);
      if (answer.ok) return new Uint8Array(await answer.arrayBuffer());
      await answer.body?.cancel();
      if (answer.status === 404) return undefined;
      throw new Error("The map storage refused a file.");
    },
    async readPart(name, offset, length) {
      const range = [offset, offset + length - 1].join("-");
      const answer = await ask(name, { Range: `bytes=${range}` });
      const version = answer.headers.get("etag");
      // Any other answer could be the whole map, which is far too big to hold in memory.
      if (answer.status !== 206 || !version) {
        await answer.body?.cancel();
        throw new Error("The map storage didn't give part of the map.");
      }
      return { data: await answer.arrayBuffer(), version };
    },
  };
}

/** A map file, for the `pmtiles` package. When the file changed since its index was read, it says so. */
export function mapSource(files: MapFiles, name: string): Source {
  return {
    getKey: () => name,
    async getBytes(offset, length, _signal, etag) {
      const { data, version } = await files.readPart(name, offset, length);
      if (etag !== undefined && etag !== version) throw new EtagMismatch();
      return { data, etag: version };
    },
  };
}
