import type { Audience, RepeatRule } from "@questing/shared/choices";

// G1 and G2 haven't registered their flags yet. Keep both the form and
// offline validation closed until those features can honor the choices.
export function postingFeatures() {
  return { favorites: false, regulars: false };
}

export const repeatLabels = {
  weekly: "Every week",
  every_two_weeks: "Every 2 weeks",
  monthly: "Every month",
} satisfies Record<RepeatRule, string>;

export const audienceLabels = {
  everyone: "Everyone nearby",
  favorites_first: "Favorites first",
  regulars: "Make them your regular",
} satisfies Record<Audience, string>;

export const headStarts = [1, 24, 72, 168] as const;
export const headStartLabels = {
  1: "1 hour",
  24: "1 day",
  72: "3 days",
  168: "1 week",
} satisfies Record<(typeof headStarts)[number], string>;

// No worker directory is connected. Only tests provide synthetic choices.
export function postingPeople(): readonly { id: string; name: string }[] {
  return [];
}

export const responseHours = [12, 24, 48] as const;
export const responseLabels = { 12: "12 hours", 24: "1 day", 48: "2 days" };
export const maxRegulars = 20;
