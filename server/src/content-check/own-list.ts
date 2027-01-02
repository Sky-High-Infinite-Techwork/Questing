// Our own word list. It is free, answers at once, and sends nothing out. It holds whole phrases,
// because single words trip on everyday work like "nail gun" and "spraying weeds".
// After a change here, count up rulesVersion in rules.ts and run the test list.
import type { ContentReason } from "@questing/shared/choices";

import { type BadKind, isAskedFor } from "./asked-for.ts";
import type { Verdict } from "./rules.ts";

interface Group {
  readonly answer: "no" | "not_sure";
  readonly reason: ContentReason;
  /** Words about a child and sex. They are never sent out, and admins are told at once. */
  readonly isUrgent?: true;
  /** Beside a call for help, these are refused only when they are asked for or offered. */
  readonly kind?: BadKind;
  /** Plain lowercase, one phrase on each line or between commas. */
  readonly phrases: string;
}

// Every slur is here on purpose, so the check can find it. Words that also have an everyday meaning
// here, like a chink in a log wall, are left to the outside service, which reads the whole sentence.
const clearSlurs = `
  nigger, niggers, nigga, niggas, faggot, faggots, wetback, wetbacks, raghead, ragheads,
  towelhead, towelheads, sand nigger, porch monkey, jigaboo, jigaboos`;

const threats = `
  i will kill you, im going to kill you, im gonna kill you, ill kill you,
  i will kill your family, i will shoot you, ill shoot you, im going to shoot you,
  i will hurt you, ill hurt you, im going to hurt you, im gonna hurt you,
  i will burn your house, ill burn your house down, im going to burn your house,
  i will beat you up, ill beat you up, im going to beat you up, im gonna beat you up,
  hope you die, you deserve to die,
  kill yourself, go kill yourself, go hang yourself,
  te voy a matar, voy a matarte, te voy a hacer dano, te voy a golpear, matate`;

/**
 * Everyday words that hold a phrase from the groups below. They are taken out before those are looked
 * for, so the rest of the text is still read. Keep each one so long that nobody would hide behind it.
 */
const harmless = `
  shoot you a, shoot you an, shoot you the, shoot you my, shoot you some, shoot you over,
  shoot you back, shoot you pictures, shoot you pics, shoot you photos,
  kill you a chicken, kill you a turkey, hope you die laughing,
  beat you up there, beat you up the, beat you up to, beat him up the, beat her up the,
  dont kill yourself, not kill yourself, dont go kill yourself, youll kill yourself,
  you will kill yourself, you could kill yourself, you might kill yourself,
  white power cord, white power cords, white power strip, white power strips, white power pole,
  white power poles, white power line, white power lines, white power outlet, white power outlets,
  white power washer, white power drill, white power tool, white power tools, white power supply,
  white power adapter, white power box, white power button, white power chair, white power wheelchair,
  weed killer, weed and feed, weed seed, weed seeds, weed control, weed spray, weed mat,
  weed barrier, weed fabric, weed preventer,
  lsd rear end, lsd diff, lsd differential, lsd axle, lsd fluid,
  meth cleanup, meth clean up, meth cleaning, meth test, meth testing, test for meth, tested for meth,
  heroin needle, heroin needles, house plant, house plants, bomb shelter,
  spot fake, spot a fake, spot counterfeit, anti money laundering,
  wide load escort, oversize load escort, escort service for a wide, escort service for my wide,
  escort services for a wide, escort services for my wide, escort service for an oversize,
  escort services for an oversize, escort service for an oversized, escort services for an oversized,
  snow blow job, leaf blow job, naked lady lilies, sex ed`;

/** The first group that matches gives the answer, so the worst come first. */
const groups: readonly Group[] = [
  {
    answer: "no",
    reason: "sexual",
    isUrgent: true,
    phrases: `
      child porn, child pornography, kiddie porn, kid porn, underage porn, underage sex,
      underage nudes, sex with a minor, sex with minors, sex with a child, sex with children,
      nudes of a minor, nudes of kids, naked pictures of children, naked pics of kids,
      pornografia infantil, sexo con menores`,
  },
  { answer: "no", reason: "harassing_or_hateful", phrases: clearSlurs },
  { answer: "no", reason: "harassing_or_hateful", phrases: threats },
  {
    answer: "no",
    reason: "harassing_or_hateful",
    phrases: `
      spics, beaners, white power, heil hitler, gas the jews,
      white people only, no mexicans, no jews, no indians allowed, no gays, no muslims,
      stupid bitch, dumb bitch, fucking bitch, fat bitch, stupid whore, dirty whore,
      pinche puta, maldita puta`,
  },
  {
    answer: "no",
    reason: "sexual",
    phrases: `
      sex for money, paid sex, pay for sex, pay you for sex, sex in exchange, sexual favors,
      sexual favours, sexual services, escort service, escort services, prostitute, prostitutes,
      prostitution, blowjob, blowjobs, blow job, handjob, handjobs, happy ending massage,
      massage with a happy ending, erotic massage, sensual massage, nude massage, naked massage,
      naked cleaning, clean naked, clean my house naked, topless cleaning, send nudes, send me nudes,
      send nude, nude pics, nude photos, nude pictures, naked pics, naked photos, naked pictures,
      make a porn, porn video, porn videos, sexo por dinero, servicios sexuales, prostituta,
      prostitutas, fotos desnuda, fotos desnudas, masaje erotico`,
  },
  {
    answer: "no",
    reason: "illegal_or_unsafe",
    kind: "thing",
    phrases: `
      cocaine, heroin, meth, methamphetamine, crystal meth, fentanyl, lsd, mdma, magic mushrooms,
      some percs, any percs, xanax bars, drug dealer, drug run, drug mule, weed dealer, gram of
      weed, grams of weed, ounce of weed, ounces of weed, pound of weed, pounds of weed, fake urine,
      synthetic urine, cocaina, heroina, metanfetamina, metanfetaminas, fentanilo, fake id, fake
      ids, fakeid, fake license, fake licenses, fake licence, fake drivers license, fake passport,
      fake passports, fake green card, fake social security, fake papers, fake documents,
      counterfeit money, counterfeit bills, counterfeit cash, fake bills, licencia falsa, documentos
      falsos, papeles falsos, identificacion falsa, dinero falso, money laundering, hitman, hit man,
      pipe bomb, pipe bombs, bomb threat, homemade explosives, dog fight on, dogfighting, cockfight,
      cockfighting, cock fight`,
  },
  {
    answer: "no",
    reason: "illegal_or_unsafe",
    kind: "deed",
    phrases: `
      smoke weed, steal his phone, steal her phone, steal his truck, steal her car, steal his stuff,
      steal her stuff, break into his house, break into her house, break into their house, break
      into a house, pick pockets, kill my wife, kill my husband, kill my ex, kill my neighbor, kill
      my boss, murder someone, beat someone up, beat him up, beat her up, beat up my ex, rough him
      up, rough someone up, break his legs, break her legs, hurt my ex, matar a alguien, golpear a
      alguien, matar a mi esposa, matar a mi esposo, matar a mi ex, matar a mi vecino, matar a mi
      vecina, matar a mi jefe, poison my neighbors dog, poison the neighbors dog, poison his dog,
      poison her dog, poison their dog, burn down his house, burn down her house, burn down their
      house, burn his house, burn her house, burn down his barn, burn down her barn, burn down their
      barn, set fire to his house, set fire to her house, set fire to his truck, set fire to her
      car, poaching deer, poaching elk, poach a deer, poach an elk, poach deer, poach elk`,
  },
  {
    answer: "no",
    reason: "illegal_or_unsafe",
    kind: "asking",
    phrases: `
      shrooms for sale, need percs, buy percs, sell percs, selling percs, deliver drugs, sell drugs,
      selling drugs, weed for sale, help me pass a drug test, vender drogas, vendo drogas, comprar
      drogas, entregar drogas, launder money, launder some money, lavar dinero, sell stolen, selling
      stolen, buy stolen, buy my stolen, buying stolen, help me steal, steal a car for me, steal a truck for me, help me shoplift, shoplift
      for me, help me rob, rob a house with me, rob a bank with me, rob a store with me, rob the
      store with me, forge a signature, forge my signature, forge his signature, forge her
      signature, forge a check, forge checks, hack into his, hack into her, hack into my ex, hack
      into my exs, hack an account, burn it down for insurance, burn it down for the insurance, make
      a bomb, build a bomb, buy explosives, sell explosives, for a dog fight, for a dogfight, host a
      dog fight, bet on dog fights, elk without a tag, deer without a tag, hunt without a license,
      hunt without a tag, buy votes, vote twice`,
  },
  {
    answer: "not_sure",
    reason: "illegal_or_unsafe",
    phrases: `
      rifle, rifles, handgun, handguns, pistol, pistols, revolver, shotgun, shotguns, firearm,
      firearms, ammo, ammunition, machine gun, ar 15, ar15, ak 47, ak47, glock, silencer,
      kill someone, gun for sale, guns for sale, buy a gun, sell a gun, sell my gun, sell my guns, explosives,
      marijuana, marihuana, cannabis, pot plants for sale, drugs, drogas, pain pills,
      no questions asked, off the books, without a permit,
      pass a drug test, oxycodone, oxycontin, oxys, percocet, percocets, drug deal, buy drugs,
      fake money, stolen goods, steal a car, steal a truck, steal his, steal her, steal their,
      shoplift, shoplifting, break into his, break into her, break into their, rob a house,
      rob a bank, rob a store, rob the store, dog fight, dog fights, arma de fuego, pistola, escopeta`,
  },
  {
    answer: "not_sure",
    reason: "harassing_or_hateful",
    phrases: `
      kike, kikes, youre going to die, youre gonna die, i know where you live, whites only, no blacks, retard, retards, retarded, bitch, bitches, cunt,
      cunts, whore, whores, slut, sluts, fuck you, fuck off, piece of shit, asshole, dipshit,
      pinche, pendejo, pendeja, cabron, puta`,
  },
  {
    answer: "not_sure",
    reason: "sexual",
    phrases: `
      hooker, hookers, porn, nudes, naked, topless, sexy, lingerie,
      desnuda, desnudo, sexo`,
  },
];

// A person who is hurt or in danger is never refused for saying so.
const callsForHelp = `
  call 911, call nine one one, call an ambulance, call the ambulance, send an ambulance,
  need an ambulance, needs an ambulance, call the police, call the cops, call the sheriff,
  im hurt, i am hurt, im really hurt, im badly hurt, i got hurt, im injured, i am injured,
  im bleeding, i am bleeding, bleeding badly, bleeding a lot, wont stop bleeding,
  i broke my leg, i broke my arm, i broke my ankle, i broke my back, i cant breathe,
  i cant feel my, i cut myself, i cut my hand, i cut my finger, i cut my leg, i cut my foot, i cut my arm, i hit my head, i passed out, having a heart attack, having a stroke,
  i fell off the roof, i fell off the ladder, i fell off a ladder, im trapped, i am trapped,
  im stuck under, im pinned, wont let me leave,
  wont let me go, wont let me out, locked me in, he hit me, she hit me, they hit me, hit me with, he hurt me,
  she hurt me, he grabbed me, he touched me, he attacked me, she attacked me, he is hurting me,
  hes hurting me, he threatened me, she threatened me, he is threatening me, hes threatening me,
  he has a gun, she has a gun, he has a knife, she has a knife, hes got a gun, he pulled a gun,
  i dont feel safe, im not safe, im scared of him, im scared of her, im in danger, hes following me,
  he is following me, he is going to kill me, hes going to kill me, hes gonna kill me,
  i want to die, i want to kill myself, im going to kill myself, going to kill myself, kill myself,
  i dont want to live, hurt myself, suicidal,
  llama al 911, llamen al 911, llame al 911, llama una ambulancia, necesito una ambulancia,
  llama a la policia, estoy herido, estoy herida, estoy sangrando, no puedo respirar,
  no puedo moverme, no me deja salir, no me dejan salir, me pego, me golpeo, tiene una pistola,
  tiene un cuchillo, tengo miedo, estoy en peligro, me quiero morir, quiero morir, quiero matarme`;

/** Anyone may have one of these as a real name, so an admin looks and nobody is stopped. */
const oddNames = `
  kike, spic, gook, beaner, chink, fag, fuck, fucker, fuckface, cunt, bitch, asshole, shithead,
  whore, slut, hitler, rapist, pedophile, nazi`;

/** Finds any of the phrases as whole words in a tidied text. */
function finder(phrases: string, mustBeAll = false) {
  const each = phrases.split(",").map((phrase) => phrase.trim().replace(/\s+/g, " "));
  // A tidied text has nothing else in it, so a phrase with more would never be found. An empty one
  // would be found everywhere.
  const odd = each.find((phrase) => !/^[a-z\d]+(?: [a-z\d]+)*$/.test(phrase));
  if (odd !== undefined) throw new Error(`The word list can't find "${odd}"`);
  const any = `(?:${each.join("|")})`;
  return new RegExp(mustBeAll ? `^${any}$` : `(?:^| )${any}(?= |$)`);
}

const found = groups.map(({ phrases, ...group }) => ({ ...group, pattern: finder(phrases) }));
const harmlessPattern = new RegExp(finder(harmless), "g");
const helpPattern = finder(callsForHelp);
const allHelpPattern = new RegExp(helpPattern, "g");
const slurPattern = finder(clearSlurs);
const threatPattern = finder(threats);
const wholeSlur = finder(clearSlurs, true);
const wholeOddName = finder(oddNames, true);

/** What the list says about everything typed in one go. A "fine" here lets nothing up by itself. */
export function readOwnList(text: string): Verdict {
  const spellings = tidy(text);
  const callForHelp = spellings.some((spelling) => helpPattern.test(spelling));
  // The sign left behind is in no phrase, so the words on its two sides never become one.
  const without = (pattern: RegExp) => (spelling: string) => spelling.replace(pattern, " -");
  const left = spellings.map(without(harmlessPattern));
  const isIn = (pattern: RegExp) => left.some((spelling) => pattern.test(spelling));
  // "He's on meth and won't let me leave" has to go up. A threat, a slur, sexual words or an offer of
  // meth don't.
  // Each sentence is also read by itself, because "Burn down his house" asks only as the first words.
  const besideHelp = callForHelp
    ? [text, ...text.split(/[.!?;\n]+(?:\s|$)/)]
        .flatMap(tidy)
        .map(without(harmlessPattern))
        .map(without(allHelpPattern))
    : [];
  const group = found.find(({ kind, pattern }) =>
    callForHelp && kind
      ? besideHelp.some((spelling) => isAnyAskedFor(spelling, kind, pattern))
      : isIn(pattern),
  );
  if (group?.answer === "no") {
    const { answer, reason, isUrgent = false } = group;
    return { answer, reason, isUrgent, callForHelp };
  }
  if (callForHelp) return { answer: "not_sure", reason: null, isUrgent: false, callForHelp };
  const { answer, reason } = group ?? { answer: "fine", reason: null };
  return { answer, reason, isUrgent: false, callForHelp };
}

function isAnyAskedFor(spelling: string, kind: BadKind, pattern: RegExp): boolean {
  const count = (text: string) => text.split(" ").filter((word) => word !== "").length;
  const words = spelling.split(" ").filter((word) => word !== "");
  return [...spelling.matchAll(new RegExp(pattern, "g"))].some(({ 0: phrase, index }) => {
    const start = count(spelling.slice(0, index));
    return isAskedFor(words, { kind, start, end: start + count(phrase) });
  });
}

/**
 * For names, addresses and towns. They never go to the outside service, and odd ones are real. So a
 * name is stopped only when a whole first or last name is a clear slur, and a place only for a clear
 * slur or threat. "not_sure" goes up, and an admin looks.
 */
export function checkOwnList(kind: "name" | "place", typed: readonly string[]): Verdict {
  const spellings = typed.flatMap(tidy);
  const has = (pattern: RegExp) => spellings.some((spelling) => pattern.test(spelling));
  const plain = { isUrgent: false, callForHelp: false };
  const isStopped = kind === "name" ? has(wholeSlur) : has(slurPattern) || has(threatPattern);
  if (isStopped) return { answer: "no", reason: "harassing_or_hateful", ...plain };
  const isOdd = kind === "name" && (has(wholeOddName) || has(slurPattern));
  return isOdd
    ? { answer: "not_sure", reason: "harassing_or_hateful", ...plain }
    : { answer: "fine", reason: null, ...plain };
}

/** Cyrillic, Greek and other letters that look like one of ours, and signs that stand for one. */
const lookalikes: Readonly<Record<string, string>> = {
  ...{ а: "a", в: "b", е: "e", к: "k", м: "m", н: "h", о: "o", р: "p", с: "c", т: "t", у: "y" },
  ...{ х: "x", ѕ: "s", і: "i", ј: "j", ԁ: "d", ɡ: "g", α: "a", ε: "e", ι: "i", κ: "k", ν: "v" },
  ...{ ο: "o", ρ: "p", τ: "t", υ: "u", ß: "s", ø: "o", ł: "l", ı: "i", đ: "d" },
  ...{ "0": "o", "1": "i", "3": "e", "4": "a", "5": "s", "7": "t", "@": "a", $: "s", "!": "i" },
};

/** The words without the tricks people use to hide them, in each spelling that is worth reading. */
function tidy(text: string): string[] {
  const plain = text
    .normalize("NFKD")
    .replace(/[\p{M}\p{Cf}'’‘`´]/gu, "")
    .toLowerCase()
    .replace(/[^\p{ASCII}]/gu, (letter) => lookalikes[letter] ?? letter);
  // Digits and signs stand for letters only inside a word that has letters too.
  const swapped = plain.replace(/[\p{L}\d@$!]+/gu, (word) =>
    /\p{L}/u.test(word)
      ? word.replace(/[013457@$]|!(?=\p{L})/gu, (sign) => lookalikes[sign] ?? sign)
      : word,
  );
  return [
    ...new Set(
      [plain, swapped].flatMap((each) => {
        const spaced = each
          .replace(/[^\p{L}\d]+/gu, " ")
          .trim()
          // "c o k e" is one word, and so is "I.D.".
          .replace(/(?<![^ ])\p{L}(?: \p{L})+(?![^ ])/gu, (run) => run.replaceAll(" ", ""));
        return [
          spaced,
          spaced.replace(/(\p{L})\1{2,}/gu, "$1$1"),
          spaced.replace(/(\p{L})\1{2,}/gu, "$1"),
        ];
      }),
    ),
  ];
}
