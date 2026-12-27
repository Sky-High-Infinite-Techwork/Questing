// The test site and the phone apps must always be the same commit, so both deploy on the same changes.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import { parse } from "yaml";

import { readSetup } from "./setup.ts";

interface PhoneBuild {
  readonly on: { readonly push: { readonly branches: string[]; readonly paths: string[] } };
  readonly env: { readonly NODE_VERSION: string };
}

const phoneBuildFile = new URL("../../../.github/workflows/phone-build.yml", import.meta.url);
const phoneBuild = parse(readFileSync(phoneBuildFile, "utf8")) as PhoneBuild;
const site = readSetup();

await test("the test site deploys on the same changes as the phone apps", () => {
  assert.deepEqual([site.branch], phoneBuild.on.push.branches);
  assert.deepEqual([...site.buildFilter.paths].sort(), [...phoneBuild.on.push.paths].sort());
});

await test("the test site is built with the same Node version as the phone apps", () => {
  const version = site.envVars.find(({ key }) => key === "NODE_VERSION")?.value;
  assert.equal(version, phoneBuild.env.NODE_VERSION);
});
