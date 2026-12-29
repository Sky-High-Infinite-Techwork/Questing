// The choices on step 2 of a post: how each one starts, and what is sent for it.
import type { QuestDetails } from "@questing/shared/actions/posting";
import type { HiringMode, QuestKind, ToolSource } from "@questing/shared/choices";
import { jobSuggestions } from "@questing/shared/job-suggestions";
import { alwaysNeedsBackgroundCheck, type JobType } from "@questing/shared/job-types";

/** The most a quest can hold. The contract refuses more. */
export const MOST_TOOLS = 50;
export const LONGEST_TOOL = 60;

export interface Tool {
  name: string;
  source: ToolSource;
}

/** What step 1 decided, which changes what step 2 shows and sends. */
export interface Job {
  jobType: JobType;
  kind: QuestKind;
  hiringMode: HiringMode;
}

type SentAsPicked = Pick<
  QuestDetails,
  "proof" | "materials" | "workerMaterialsAllowed" | "dontShowcase"
>;

/** What the person picked. A choice that is hidden right now keeps its answer here. */
export interface Options extends SentAsPicked {
  counterOffersAllowed: boolean;
  /** Their own answer. `needsCheck` says what counts for the job. */
  needsCheck: boolean;
  /** Null until they change the list, so it follows the kind of work. */
  tools: Tool[] | null;
}

export const newOptions: Options = {
  proof: { photos: true, video: false, note: true },
  counterOffersAllowed: true,
  needsCheck: false,
  materials: "none",
  workerMaterialsAllowed: true,
  tools: null,
  dontShowcase: false,
};

/** Only a paid job that workers apply for has a price to counter. */
export function canCounter({ kind, hiringMode }: Job): boolean {
  return kind === "paid" && hiringMode === "apply";
}

export function needsCheck(options: Options, { jobType }: Job): boolean {
  return options.needsCheck || alwaysNeedsBackgroundCheck(jobType);
}

export function toolsFor({ tools }: Options, { jobType }: Job): Tool[] {
  if (tools) return tools;
  return jobSuggestions[jobType].usualTools
    .slice(0, 1)
    .map((name) => ({ name, source: "worker_brings" }));
}

export function findTool(tools: Tool[], name: string): Tool | undefined {
  return tools.find((tool) => tool.name.toLowerCase() === name.toLowerCase());
}

/** What the server gets. A choice that doesn't fit the job is sent as off. */
export function optionsToSend(options: Options, job: Job) {
  return {
    proof: options.proof,
    counterOffersAllowed: options.counterOffersAllowed && canCounter(job),
    needsCheck: needsCheck(options, job),
    materials: options.materials,
    workerMaterialsAllowed: options.workerMaterialsAllowed && options.materials !== "none",
    tools: toolsFor(options, job),
    dontShowcase: options.dontShowcase,
  };
}
