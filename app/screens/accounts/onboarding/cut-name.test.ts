import { cutName } from "./cut-name";

const splitter = new Intl.Segmenter("en");

/** What can sit right before the limit, and what a character after it may or may not join. */
const BEFORE = {
  "a letter": "a",
  "a picture": "\u{1f642}",
  "a picture and a joiner": "\u{1f469}\u{1f3fd}\u200d",
  "a picture with every other kind of style, and a joiner":
    "\u{1f3f4}\u200c\uff9e\uff9f\u{e0067}\u200d",
  "half a flag": "\u{1f1fa}",
  "a Korean letter still open": "\u1112\u1161",
  "a first Korean consonant": "\u1112",
  "a ready-made Korean letter still open": "\ud558",
  "a finished Korean letter": "\ud55c",
  "a new line": "\n",
  "half a new line": "\r",
  "an Arabic number sign": "\u0600",
};

// Every character there is, but not the 100,000 Chinese ones and private ones, which all act like
// a plain letter.
const EVERY: string[] = [];
for (let code = 0; code < 0xe0200; code += 1) {
  const character = String.fromCodePoint(code);
  if (!/^[\p{Cn}\p{Co}\p{Script=Han}]/u.test(character)) EVERY.push(character);
}

// The same answers as Node's own splitter, which the phone may not have.
test.each(Object.entries(BEFORE))(
  "every character there is, right after %s at the limit",
  (_, before) => {
    // One letter with many accents, because one long character is much quicker to read than many.
    const start = `e${"\u0301".repeat(99 - before.length)}`;
    const wrong = EVERY.filter((next) => {
      const [first = { segment: "" }] = splitter.segment(before + next);
      const canCutHere = first.segment === before;
      const name = `${start}${before}${next}a`;
      return (cutName(name).length === 100) !== canCutHere;
    });
    expect(wrong.map((next) => next.codePointAt(0)?.toString(16))).toEqual([]);
  },
);

test("a letter ending in a joiner stays whole before any letter", () => {
  // The splitter glues two Malayalam consonants here. The first is already whole, so it stays.
  const name = `${"a".repeat(97)}\u0d23\u0d4d\u200d\u0d15`;
  expect(cutName(name)).toBe(name.slice(0, 100));
});
