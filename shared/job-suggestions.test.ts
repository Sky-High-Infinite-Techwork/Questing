// Checks that each kind of work's suggestions can be matched to a title and saved on a quest.
import assert from "node:assert/strict";
import { test } from "node:test";

import { questDetails } from "./actions/posting.ts";
import { jobSuggestions } from "./job-suggestions.ts";
import { jobTypes } from "./job-types.ts";

const questTools = questDetails.options[0].shape.tools;

test("every kind of work has title words, each one lowercase word listed once", () => {
  for (const jobType of jobTypes) {
    const { titleWords } = jobSuggestions[jobType];
    assert.ok(titleWords.length > 0, jobType);
    assert.equal(new Set(titleWords).size, titleWords.length, jobType);
    for (const word of titleWords) assert.match(word, /^[a-z]+$/, jobType);
  }
});

test("a quest can list all the usual tools for its kind of work", () => {
  for (const jobType of jobTypes) {
    const { usualTools } = jobSuggestions[jobType];
    const tools = usualTools.map((name) => ({ name, source: "worker_brings" }));
    assert.equal(questTools.safeParse(tools).success, true, jobType);
    assert.equal(new Set(usualTools).size, usualTools.length, jobType);
  }
});
