// The quest that every part of quest details is about.
import type { loadQuest } from "@questing/shared/actions/posting";
import type { z } from "zod";

export type Quest = z.output<typeof loadQuest.output>;
