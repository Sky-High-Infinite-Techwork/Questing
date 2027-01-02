// Whether someone asks for or offers a bad thing, or only tells about it. Beside a call for help that
// decides: "he's on meth and won't let me leave" goes up, and "I'm hurt. Selling meth" doesn't. When
// it isn't clear it goes up, because a person in danger is never refused.

const wordsOf = (phrases: string) =>
  new Set(phrases.split(",").map((phrase) => phrase.trim().replace(/\s+/g, " ")));

/** Words that ask or offer, when they come shortly before the bad thing. */
const asks = wordsOf(`
  need, want, wanted, looking for, looking to, seeking, buy, buying, sell, selling, hire, hiring, pay, paying, trade,
  trading, deliver, delivering, make, making, get me, get us, find me, bring me, pick up,
  can you, could you, will you, would you, ill give,
  necesito, busco, buscamos, quiero, vendo, vendemos, compro, pago, ofrezco, consigueme, traeme`);

/** The same, when they come shortly after it. */
const asksAfter = wordsOf(`
  for sale, cheap, for cash, pay cash, i will pay, ill pay, will pay, paying, instructions, delivered,
  text me, message me, call me, hit me up, need a hand, needed, available, prices, a gram, per gram,
  an ounce, each, en venta, barato, barata, te pago, buen precio`);

/** After something to do, and not after a thing: "he left the meth for me" asks for nothing. */
const asksAfterDeed = wordsOf("for me, for us, with me, por mi, para mi");

/** Someone else. What they do or make a person do is told, not asked for. */
const others = wordsOf(`
  he, she, they, it, him, them, hes, shes, theyre, theyve, someone, somebody, everyone, guy, guys, man,
  men, woman, kid, kids, people, boss, ex, husband, wife, boyfriend, girlfriend, dad, father, stepdad,
  mom, mother, son, daughter, brother, sister, uncle, cousin, friend, roommate, neighbor, neighbors,
  owner, crew, coworker, coworkers, worker, workers, dude, dudes, girl, girls, boy, boys, family,
  stranger, el, ella, ellos, ellas, alguien, hombre, jefe, esposo, esposa, novio`);

/** These tell about it too: a no, something in the past, or what someone else wants. */
const tells = wordsOf(`
  was, were, tried, saw, caught, wants, makes, made, forces, forced, tells, told, asks, asked, says,
  said, until, unless, dont, didnt, wont, never, not, refused, refuse,
  me obliga, me obligan, estaba, quiere, quieren, hasta que`);

/** What can stand between them and what they do. */
const links = wordsOf(`
  is, are, be, been, has, have, had, keeps, kept, tries, trying, try, want, to, make, making, force,
  forcing, threatens, threatened, will, would, going, gonna, about, me, us, her, my, i, we, you, do,
  still, also, just, now, here, and, or, if, help, paid, pay, sell, selling, buy, buying,
  a, que, esta, estan, va, van, vender, comprar`);

/** With one of these, it is something a person took. */
const uses = wordsOf(`
  on, off, took, take, taking, takes, using, used, uses, use, did, does, smoke, smokes, smoked,
  smoking, had, gave, stop, stopped, quit, quitting, hooked, addicted, tomo, toma`);

/** The asking ends at one of these: "need help, he took heroin". */
const breaks = wordsOf(`
  -, help, hurry, here, out, from, away, under, overdose, overdosed, overdosing, narcan, has, have,
  doctor, medic, medics, paramedics,
  nurse, hospital, ambulance, police, cops, sheriff, i, we, im, ayuda, tiene, policia`);

const times = wordsOf(`
  second, seconds, minute, minutes, min, mins, hour, hours, hr, hrs, day, days, week, weeks, month,
  months, year, years, times, people, miles, am, pm, minutos, horas, dias, veces`);

/** How many words may stand in between. */
const reach = 4;

/** Whether one of them starts at this word. */
const startsAt = (words: readonly string[], index: number, phrases: ReadonlySet<string>) =>
  [1, 2, 3].some((size) => phrases.has(words.slice(index, index + size).join(" ")));

export type BadKind =
  /** It asks by itself, like "help me steal". */
  | "asking"
  /** Something to do, like "burn down his house". */
  | "deed"
  /** Something to have, like "fake id". */
  | "thing";

/**
 * Whether the words from `start` up to `end` are asked for or offered. A "-" stands where a harmless
 * phrase or the call for help was.
 */
export function isAskedFor(
  words: readonly string[],
  { kind, start, end }: { readonly kind: BadKind; readonly start: number; readonly end: number },
): boolean {
  if (isTold(words, start)) return false;
  if (kind === "asking") return true;
  if (words[start - 1] === "no") return false;
  if ([1, 2].some((back) => uses.has(words[start - back] ?? ""))) return false;

  const before = words[start - 1];
  // "Beat her up" may also tell what happened.
  const isOrder = kind === "deed" && !/^(?:beat|hurt)$/.test(words[start] ?? "");
  if (isOrder && (before === undefined || before === "-" || before === "please")) return true;

  for (let index = start - 1; index >= 0 && index >= start - reach - 1; index -= 1) {
    if (startsAt(words, index, asks) && !isWish(words, index) && !isTold(words, index)) return true;
    if (endsAsking(words, index)) break;
  }
  for (let index = end; index < words.length && index <= end + reach; index += 1) {
    if (startsAt(words, index, asksAfter)) return true;
    if (kind === "deed" && (startsAt(words, index, asksAfterDeed) || isPrice(words, index)))
      return true;
    if (endsAsking(words, index)) break;
  }
  return false;
}

/** Not for "someone to sell" or "a man who will", which is a person being looked for. */
const isSomeoneElse = (words: readonly string[], index: number) =>
  (startsAt(words, index, tells) && !/^(?:who|anyone|anybody)$/.test(words[index - 1] ?? "")) ||
  (startsAt(words, index, others) && !/^(?:to|who|that)$/.test(words[index + 1] ?? ""));

const endsAsking = (words: readonly string[], index: number) =>
  breaks.has(words[index] ?? "") || uses.has(words[index] ?? "") || isSomeoneElse(words, index);

/** "I want to" is about themselves. What comes after it may still ask: "I want to buy". */
const isWish = (words: readonly string[], index: number) =>
  /^(?:need|want|wanted) to$/.test(words.slice(index, index + 2).join(" "));

/** Whether someone else does what comes at this word: "they make me sell", and not "someone to sell". */
function isTold(words: readonly string[], start: number): boolean {
  for (let index = start - 1; index >= 0 && index >= start - reach - 1; index -= 1) {
    if (isSomeoneElse(words, index)) return true;
    if (!links.has(words[index] ?? "")) return false;
  }
  return false;
}

const isPrice = (words: readonly string[], index: number) =>
  /^\d{2,5}$/.test(words[index] ?? "") && !times.has(words[index + 1] ?? "");
