// The one address the host calls every minute to run timed jobs: POST /jobs/run.
import { requestJobs } from "../../../src/actions/repeat/request-jobs.ts";
import { fileJobs } from "../../../src/files/files.ts";
import { answerHost } from "../../../src/jobs/answer-host.ts";
import type { JobSetup } from "../../../src/jobs/run-jobs.ts";
import { notifyJobs } from "../../../src/notify/notify.ts";
import { standInJobs } from "../../../src/services/files/stand-in.ts";
import { actions, clock, db, files, isTestSite, contactJobs, postingJobs } from "../../setup.ts";

const setup: JobSetup = {
  db,
  // Each section adds its jobs here.
  // Payments and messages plug the push service in here. Until then, no push is sent.
  kinds: {
    ...notifyJobs(db),
    ...requestJobs({ db, actions, clock }),
    ...fileJobs(files),
    ...contactJobs,
    ...postingJobs,
    ...(isTestSite && standInJobs({ db, clock })),
  },
  clock,
};

export async function POST(request: Request): Promise<Response> {
  return answerHost(request, { ...setup, jobsKey: process.env.QUESTING_JOBS_KEY });
}
