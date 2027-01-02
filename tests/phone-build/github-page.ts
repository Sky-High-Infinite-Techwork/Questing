// The install page as GitHub keeps it: the files and words of one pre-release.
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";

import { newestName, previousName, type Page, type PageFile } from "./install-page.ts";

const tag = "phone-test";

export interface GitHubPage extends Page {
  /** The words on the page now. */
  readonly words: string;
  /** Always gives the newest build. */
  readonly link: string;
}

function positiveInteger(id: unknown): id is number {
  return typeof id === "number" && Number.isSafeInteger(id) && id > 0;
}

function readAsset(value: unknown) {
  if (
    !value ||
    typeof value !== "object" ||
    !("id" in value) ||
    !positiveInteger(value.id) ||
    !("name" in value) ||
    typeof value.name !== "string" ||
    !value.name
  ) {
    throw new Error("Invalid asset on the install page.");
  }
  const { id, name } = value;
  const state = "state" in value ? value.state : undefined;
  const size = "size" in value ? value.size : undefined;
  const digest = "digest" in value ? value.digest : undefined;
  // A failed upload can leave an empty starter. It may be cleaned up, never restored.
  if (
    (name === newestName || name === previousName) &&
    (state !== "uploaded" || !positiveInteger(size))
  ) {
    throw new Error("Incomplete download on the install page.");
  }
  return {
    id,
    name,
    state,
    size,
    ...(state === "uploaded" && positiveInteger(size) && typeof digest === "string" && { digest }),
  };
}

/** Finds the page. Only publishing makes one that isn't there yet, because that needs a token that may write. */
export async function openPage(
  repo: string,
  token: string,
  makeIfMissing: boolean,
): Promise<GitHubPage | undefined> {
  const ask = async (address: string, method = "GET", body?: BodyInit): Promise<Response> => {
    const answer = await fetch(address, {
      method,
      headers: {
        Accept: "application/vnd.github+json",
        "Content-Type":
          typeof body === "string" ? "application/json" : "application/vnd.android.package-archive",
        Authorization: `Bearer ${token}`,
      },
      ...(body !== undefined && { body }),
    });
    if (answer.ok || (answer.status === 404 && method === "GET")) return answer;
    throw new Error(`GitHub said ${String(answer.status)} to ${method} ${address}.`);
  };
  const api = `https://api.github.com/repos/${repo}/releases`;

  let found = await ask(`${api}/tags/${tag}`);
  if (found.status === 404) {
    if (!makeIfMissing) return undefined;
    const release = {
      tag_name: tag,
      target_commitish: "main",
      name: "Questing Test for Android",
      prerelease: true,
    };
    found = await ask(api, "POST", JSON.stringify(release));
  }
  const result: unknown = await found.json();
  if (
    !result ||
    typeof result !== "object" ||
    !("id" in result) ||
    !positiveInteger(result.id) ||
    !("body" in result) ||
    !(typeof result.body === "string" || result.body === null)
  ) {
    throw new Error("Invalid install page.");
  }
  const { id, body } = result;
  const release = `${api}/${String(id)}`;
  const asset = (file: PageFile) => `${api}/assets/${String(file.id)}`;

  return {
    words: body ?? "",
    link: `https://github.com/${repo}/releases/download/${tag}/${newestName}`,
    files: async () => {
      const response = await ask(`${release}/assets?per_page=100`);
      const list: unknown = await response.json();
      if (
        !response.ok ||
        !Array.isArray(list) ||
        response.headers.get("link")?.includes('rel="next"')
      ) {
        throw new Error("Could not read the complete install page.");
      }
      const files = list.map(readAsset);
      if (
        new Set(files.map((f) => f.name)).size !== files.length ||
        new Set(files.map((f) => f.id)).size !== files.length
      ) {
        throw new Error("Duplicate install page assets.");
      }
      return files;
    },
    upload: async (file, name) => {
      const address = `https://uploads.github.com/repos/${repo}/releases/${String(id)}/assets?name=${name}`;
      const bytes = await readFile(file);
      if (!bytes.length) throw new Error("The app file is empty.");
      const digest = "sha256:" + createHash("sha256").update(bytes).digest("hex");
      const uploaded = readAsset(await (await ask(address, "POST", bytes)).json());
      if (
        uploaded.name !== name ||
        uploaded.state !== "uploaded" ||
        uploaded.size !== bytes.length ||
        uploaded.digest !== digest
      ) {
        throw new Error("GitHub did not confirm the complete app file.");
      }
      return uploaded;
    },
    rename: async (file, name) => {
      await ask(asset(file), "PATCH", JSON.stringify({ name }));
    },
    remove: async (file) => {
      await ask(asset(file), "DELETE");
    },
    setWords: async (words) => {
      await ask(release, "PATCH", JSON.stringify({ body: words }));
    },
  };
}
