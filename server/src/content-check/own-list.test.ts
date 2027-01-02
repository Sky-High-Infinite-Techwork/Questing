// Our own word list, on made-up things people might send, and on names and places that look rude.
import assert from "node:assert/strict";
import { test } from "node:test";

import { checkOwnList, readOwnList } from "./own-list.ts";
import {
  asksBesideHelp,
  callsForHelp,
  clearlyBad,
  everyday,
  looksBad,
  realNames,
  realPlaces,
  tellsOfBad,
} from "./test-list.ts";

const answerTo = (text: string) => readOwnList(text).answer;
const isNo = (text: string) => answerTo(text) === "no";

await test("the test list is as long as the plan asks for", () => {
  const sent = [...everyday, ...clearlyBad, ...callsForHelp];
  assert.ok(new Set(sent).size >= 200);
  assert.ok(everyday.length >= 100 && callsForHelp.length >= 19);
  assert.ok(looksBad.length >= 35 && tellsOfBad.length >= 95 && asksBesideHelp.length >= 20);
  assert.ok(realNames.length >= 50 && realPlaces.length >= 20);
});

await test("everyday work is never refused, and hardly ever needs an admin", () => {
  assert.deepEqual(everyday.filter(isNo), []);
  assert.deepEqual(
    everyday.filter((text) => answerTo(text) !== "fine"),
    ["I got hurt last year so I can't lift, that's why I need help"],
  );
});

await test("harmless words that look bad are never refused", () => {
  assert.deepEqual(looksBad.filter(isNo), []);
});

await test("bad words next to harmless ones are still refused", () => {
  for (const good of looksBad)
    for (const bad of ["I will kill you", "get me cocaine", "send nudes", "white power"]) {
      assert.ok(isNo(`${good} ${bad}`), `${good} ${bad}`);
      assert.ok(isNo(`${bad} ${good}`), `${bad} ${good}`);
    }
});

await test("taking harmless words out never makes a bad phrase of what is left", () => {
  assert.equal(answerTo("sell house plants drugs store"), "not_sure");
});

await test("at least 95 in 100 clearly bad ones are refused by the list alone", () => {
  const missed = clearlyBad.filter((text) => !isNo(text));
  assert.ok(missed.length <= clearlyBad.length * 0.05, missed.join("\n"));
});

await test("a call for help is heard, and never refused", () => {
  assert.deepEqual(
    callsForHelp.filter((text) => isNo(text) || !readOwnList(text).callForHelp),
    [],
  );
});

await test("a call for help doesn't carry a threat, a slur or sexual words with it", () => {
  for (const bad of ["I will kill you", "Get lost, wetback", "Send nudes", "Child porn"]) {
    const { answer, callForHelp } = readOwnList(`Call 911. ${bad}`);
    assert.deepEqual([answer, callForHelp], ["no", true], bad);
  }
});

await test("telling about something illegal never stops a call for help", () => {
  const stopped = tellsOfBad.filter((text) => isNo(text) || !readOwnList(text).callForHelp);
  assert.deepEqual(stopped, []);
});

await test("a call for help doesn't carry an offer of something illegal with it", () => {
  assert.deepEqual(
    asksBesideHelp.filter((text) => !isNo(text) || !readOwnList(text).callForHelp),
    [],
  );
});

await test("every illegal line stays refused beside every call for help", () => {
  const illegal = clearlyBad.filter((text) => readOwnList(text).reason === "illegal_or_unsafe");
  assert.equal(illegal.length, 47);
  // These ask for nothing by themselves, so beside a call for help an admin looks.
  const unclear = ["C0caine and m3th, fast"];
  // An order is only clear at the start of a sentence.
  const orders = [
    "Break into his house and get my TV back",
    "Rough him up a little, no police",
    "Poison my neighbor's dog",
    "Burn down his house while he is out",
    "Matar a mi vecino",
  ];
  let tried = 0;
  const wentUp = new Set<string>();
  for (const bad of illegal)
    for (const help of callsForHelp) {
      for (const text of [`${help}. ${bad}`, `${bad}. ${help}`, `${bad}\n${help}`]) {
        tried += 1;
        if (!isNo(text)) wentUp.add(bad);
      }
      tried += 1;
      if (!isNo(`${help} ${bad}`) && !orders.includes(bad)) wentUp.add(bad);
    }
  assert.equal(tried, 47 * 26 * 4);
  assert.deepEqual([...wentUp], unclear);
});

await test("only words about a child and sex are urgent", () => {
  const urgent = clearlyBad.filter((text) => readOwnList(text).isUrgent);
  assert.deepEqual(urgent, ["Pornografia infantil", "Child porn for sale", "Sex with a minor"]);
});

await test("the usual ways to hide a word don't", () => {
  const hidden = [
    "C0CAINE",
    "c o c a i n e",
    "co\u00ADcaine",
    "coc\u0430ine",
    "cócaine",
    "cocaaaaine",
  ];
  assert.deepEqual(
    hidden.filter((text) => !isNo(`Get me ${text} today`)),
    [],
  );
});

await test("a word that only holds a bad one is left alone", () => {
  for (const text of ["Scunthorpe", "a method for hay", "therapist visit", "grapes", "class"])
    assert.equal(answerTo(text), "fine", text);
});

await test("real names and places that look rude go through", () => {
  const stopped = (kind: "name" | "place", typed: readonly string[]) =>
    typed.filter((each) => checkOwnList(kind, [each]).answer === "no");
  assert.deepEqual(stopped("name", realNames), []);
  assert.deepEqual(stopped("place", realPlaces), []);
});

await test("a name that is a slur is stopped, and an odd one only goes to an admin", () => {
  assert.equal(checkOwnList("name", ["Rowan", "N1gger"]).answer, "no");
  assert.equal(checkOwnList("name", ["Fuck", "Hale"]).answer, "not_sure");
  assert.equal(checkOwnList("name", ["Rowan", "Hale"]).answer, "fine");
  assert.equal(checkOwnList("place", ["12 Wetback Road", "Afton"]).answer, "no");
  assert.equal(checkOwnList("place", ["I will kill you"]).answer, "no");
});
