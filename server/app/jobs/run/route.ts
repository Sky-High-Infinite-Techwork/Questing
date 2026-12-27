// The one address the host calls every minute to run timed jobs: POST /jobs/run.
import { connectDatabase } from "../../../prisma/client.ts";
import { answerHost } from "../../../src/jobs/answer-host.ts";
import type { JobSetup } from "../../../src/jobs/run-jobs.ts";

// Connects on the first question it is asked, so the build and the tests need no database.
const db = connectDatabase(process.env.DATABASE_URL ?? "");

const setup: JobSetup = {
  db,
  // Each section adds its jobs here, like `...postingJobs(db)`.
  kinds: {},
  clock: () => new Date(),
};

export async function POST(request: Request): Promise<Response> {
  return answerHost(request, { ...setup, jobsKey: process.env.QUESTING_JOBS_KEY });
}
