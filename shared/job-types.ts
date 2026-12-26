// The kinds of work on Questing. The app offers these, and the server refuses any other.

/** Every kind of work, in the order the app shows them. */
export const jobTypes = [
  "Landscaping",
  "Yard cleanup",
  "Snow removal",
  "Moving",
  "General labor",
  "Handyman",
  "Fencing",
  "Painting",
  "Cleaning",
  "Firewood",
  "Farm and ranch",
  "Pet care",
  "Tech help",
  "Errands",
  "Childcare",
] as const;

export type JobType = (typeof jobTypes)[number];

export function isJobType(name: string): name is JobType {
  return (jobTypes as readonly string[]).includes(name);
}

/** Other kinds can still need a check because of the job itself, like work inside a home. */
export function alwaysNeedsBackgroundCheck(jobType: JobType): boolean {
  return jobType === "Childcare";
}
