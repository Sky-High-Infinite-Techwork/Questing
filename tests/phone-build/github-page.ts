// The install page as GitHub keeps it: the files and words of one pre-release.
import { readFile } from "node:fs/promises";

import { newestName, type Page, type PageFile } from "./install-page.ts";

const tag = "phone-test";

export interface GitHubPage extends Page {
  /** The words on the page now. */
  readonly words: string;
  /** Always gives the newest build. */
  readonly link: string;
}

interface Release {
  readonly id: number;
  readonly body: string | null;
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
    throw new Error(
      `GitHub said ${String(answer.status)} to ${method} ${address}: ${await answer.text()}`,
    );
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
  const { id, body } = (await found.json()) as Release;
  const release = `${api}/${String(id)}`;
  const asset = (file: PageFile) => `${api}/assets/${String(file.id)}`;

  return {
    words: body ?? "",
    link: `https://github.com/${repo}/releases/download/${tag}/${newestName}`,
    files: async () =>
      (await (await ask(`${release}/assets?per_page=100`)).json()) as readonly PageFile[],
    upload: async (file, name) => {
      const address = `https://uploads.github.com/repos/${repo}/releases/${String(id)}/assets?name=${name}`;
      return (await (await ask(address, "POST", await readFile(file))).json()) as PageFile;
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
