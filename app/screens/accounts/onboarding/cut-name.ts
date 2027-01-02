/** What the contract takes. */
export const LONGEST_NAME = 100;

// One whole character as a person sees it, from the Unicode standard's own rules
// (https://www.unicode.org/reports/tr29/, Table 1c). The phone's engine can't be relied on to have
// Intl.Segmenter. It is one pattern on purpose: whether two pieces belong together depends on both.
const JOINS =
  "(?:(?![\\u102b\\u102c\\u1038\\u1062-\\u1064\\u1067-\\u106d\\u1083\\u1087-\\u108c\\u108f\\u109a-\\u109c\\u1a61\\u1a63\\u1a64\\uaa7b\\uaa7d\\u{11720}\\u{11721}])" +
  "[\\p{M}\\p{Emoji_Modifier}\\u0e33\\u0eb3\\u200c\\u200d\\uff9e\\uff9f\\u{e0020}-\\u{e007f}])";
const LEADS =
  "[\\u0600-\\u0605\\u06dd\\u070f\\u0890\\u0891\\u08e2\\u0d4e\\u{110bd}\\u{110cd}\\u{111c2}\\u{111c3}\\u{113d1}\\u{1193f}\\u{11941}\\u{11a84}-\\u{11a89}\\u{11d46}\\u{11f02}]";
// Nothing joins on to these, like a new line.
const CONTROLS = `(?!${LEADS}|${JOINS})[\\p{Cc}\\p{Cf}\\p{Zl}\\p{Zp}]`;

// Korean: first consonants, vowels (with five from Kirat Rai, which join the same way), last consonants, and ready-made letters without a last consonant.
const FIRST = "[\\u1100-\\u115f\\ua960-\\ua97c]";
const VOWEL = "[\\u1160-\\u11a7\\ud7b0-\\ud7c6\\u{16d63}\\u{16d67}-\\u{16d6a}]";
const LAST = "[\\u11a8-\\u11ff\\ud7cb-\\ud7fb]";
const OPEN = `[${Array.from({ length: 399 }, (_, i) => String.fromCharCode(0xac00 + i * 28)).join("")}]`;
const KOREAN = `${FIRST}*(?:${OPEN}${VOWEL}*|${VOWEL}+|[\\uac00-\\ud7a3])${LAST}*|${FIRST}+|${LAST}+`;

const FLAG = "\\p{Regional_Indicator}{2}";
const PICTURE = "\\p{Extended_Pictographic}";
const STYLES = "[\\p{Mn}\\p{Me}\\p{Emoji_Modifier}\\u200c\\uff9e\\uff9f\\u{e0020}-\\u{e007f}]";
const PICTURES = `${PICTURE}(?:${STYLES}*\\u200d${PICTURE})*`;

const CHARACTER = new RegExp(
  `\\r\\n|${LEADS}*(?:${KOREAN}|${FLAG}|${PICTURES}|(?!${CONTROLS})[^])${JOINS}*|[^]`,
  "gu",
);

/**
 * Cuts a name to what the contract takes, keeping every whole character that fits.
 * A name that already fits stays exactly as it is.
 */
export function cutName(name: string) {
  if (name.length <= LONGEST_NAME) return name;
  let end = 0;
  for (const [character] of name.matchAll(CHARACTER)) {
    if (end + character.length > LONGEST_NAME) break;
    end += character.length;
  }
  if (end > 0) return name.slice(0, end);
  // One letter with a hundred marks on it has no better place to cut. Part of it beats an empty name.
  const isHalfAPair = /^\p{Cs}/u.test(name.slice(LONGEST_NAME));
  return name.slice(0, isHalfAPair ? LONGEST_NAME - 1 : LONGEST_NAME);
}
