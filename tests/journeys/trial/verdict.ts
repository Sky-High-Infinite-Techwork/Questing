// Trial for issue 427 only, never merged. Says what one round showed, from what the app noted.
interface Round {
  readonly name: string;
  readonly from: string;
  readonly to: string;
  readonly passed: boolean;
}

function verdict({ from, to, passed }: Round, notes: readonly string[]): string {
  const during = notes.filter((line) => line >= from && line < to);
  const has = (words: string) => during.some((line) => line.slice(25).startsWith(words));
  if (passed) return "passed";
  if (has("join")) {
    const end = during.filter((line) => /fetch failed|fetch answered|join answer/.test(line));
    return `FAILED, BUTTON PRESSED: ${end.map((line) => line.slice(25)).join("; ") || "no end noted"}`;
  }
  if (has("press")) return "FAILED, the press started but never finished";
  if (has("touch")) return "FAILED, a touch reached the app but not the button";
  return "FAILED, NO TOUCH reached the app";
}

export function summary(rounds: readonly Round[], notes: readonly string[]): string {
  const lines = rounds.map(
    (round, index) => `TRIAL ${String(index + 1)} ${round.name}: ${verdict(round, notes)}`,
  );
  const count = (name: string) => {
    const all = rounds.filter((round) => round.name === name);
    return `TRIAL ${name}: ${String(all.filter(({ passed }) => !passed).length)} of ${String(all.length)} failed`;
  };
  return [...lines, ...[...new Set(rounds.map(({ name }) => name))].map(count)].join("\n");
}
