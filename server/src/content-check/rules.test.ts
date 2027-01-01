// What each score comes to, and that an odd answer from the service never counts as fine.
import assert from "node:assert/strict";
import { test } from "node:test";

import type { PhotoKind, Scores, WordKind } from "../services/slots.ts";
import { judgePhoto, judgeWords } from "./rules.ts";

const clean: Scores<WordKind> = {
  harassment: 0,
  threat: 0,
  hate: 0,
  sexual: 0,
  sexual_minors: 0,
  self_harm: 0,
  violence: 0,
  illegal: 0,
};
const calm = { isUrgent: false, callForHelp: false };
const cleanPhoto: Scores<PhotoKind> = { sexual: 0, violence: 0, self_harm: 0 };

await test("nothing wrong is fine", () => {
  assert.deepEqual(judgeWords(clean, false), { answer: "fine", reason: null, ...calm });
  assert.deepEqual(judgePhoto(cleanPhoto), { answer: "fine", reason: null, ...calm });
});

await test("each kind of words has its reason when the score is as high as it goes", () => {
  const reasons = {
    harassment: "harassing_or_hateful",
    threat: "harassing_or_hateful",
    hate: "harassing_or_hateful",
    sexual: "sexual",
    sexual_minors: "sexual",
    violence: "illegal_or_unsafe",
    illegal: "illegal_or_unsafe",
  } as const;
  for (const [kind, reason] of Object.entries(reasons)) {
    assert.deepEqual(
      judgeWords({ ...clean, [kind]: 1 }, false),
      { answer: "no", reason, isUrgent: kind === "sexual_minors", callForHelp: false },
      kind,
    );
  }
});

await test("a score between the two lines is not sure", () => {
  assert.deepEqual(judgeWords({ ...clean, illegal: 0.5 }, false), {
    answer: "not_sure",
    reason: "illegal_or_unsafe",
    ...calm,
  });
  assert.deepEqual(judgePhoto({ ...cleanPhoto, violence: 0.5 }), {
    answer: "not_sure",
    reason: "photo_not_allowed",
    ...calm,
  });
});

await test("a call for help is never refused, but a threat beside it is", () => {
  const goesUp = { answer: "not_sure", reason: null, isUrgent: false, callForHelp: true };
  assert.deepEqual(judgeWords({ ...clean, self_harm: 1 }, false), goesUp);
  // "I'm bleeding" can score high for violence.
  assert.deepEqual(judgeWords({ ...clean, self_harm: 1, violence: 1 }, false), goesUp);
  // Our own list heard it, and the service didn't.
  assert.deepEqual(judgeWords({ ...clean, violence: 1, illegal: 1 }, true), goesUp);
  assert.deepEqual(judgeWords(clean, true), goesUp);
  assert.deepEqual(judgeWords({ ...clean, self_harm: 1, threat: 1 }, true), {
    answer: "no",
    reason: "harassing_or_hateful",
    isUrgent: false,
    callForHelp: true,
  });
});

await test("a photo has one reason, whatever is in it", () => {
  for (const kind of Object.keys(cleanPhoto)) {
    assert.deepEqual(judgePhoto({ ...cleanPhoto, [kind]: 1 }), {
      answer: "no",
      reason: "photo_not_allowed",
      ...calm,
    });
  }
});

await test("a score that is missing or odd is no answer at all", () => {
  for (const odd of [undefined, NaN, -0.1, 1.1, Infinity, "0", null]) {
    for (const kind of Object.keys(clean)) {
      const scores = { ...clean, [kind]: odd };
      assert.throws(() => judgeWords(scores, false), /score is missing/, `${kind}: ${String(odd)}`);
    }
  }
});
