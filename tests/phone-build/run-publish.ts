// Puts a finished Android app on the install page: `node run-publish.ts <app file>`.
// With no file, it only prints the commit people can install now, or nothing when there is no page.
import { openPage } from "./github-page.ts";
import { pageWords, publish, publishedCommit } from "./install-page.ts";
import { readSettings } from "./settings.ts";

const file = process.argv[2];
const repo = process.env.GITHUB_REPOSITORY;
const token = process.env.GITHUB_TOKEN;
if (!repo || !token) throw new Error("GITHUB_REPOSITORY and GITHUB_TOKEN must both be set.");

if (file) {
  const build = { file, ...readSettings(process.env) };
  const page = await openPage(repo, token, true);
  if (!page) throw new Error("GitHub made no page.");
  await publish(page, build, pageWords(build, page.link));
  console.info(`Build ${String(build.buildNumber)} is at ${page.link}`);
} else {
  const page = await openPage(repo, token, false);
  console.info(publishedCommit(page?.words ?? "") ?? "");
}
