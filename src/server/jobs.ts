import { randomBytes } from "node:crypto";
import type { ApplyResult, Issue } from "../shared/types";
import { AppError } from "./errors";

export interface JobStage {
  name: string;
  at: number;
}

export interface JobRecord {
  id: string;
  kind: "apply";
  state: "queued" | "running" | "done" | "error";
  stage: string;
  progress: number;
  created_at: number;
  started_at: number | null;
  finished_at: number | null;
  stages: JobStage[];
  result?: ApplyResult;
  error?: {
    code: string;
    message: string;
    hint?: string;
    details?: unknown;
  };
}

const jobs = new Map<string, JobRecord>();
let activeWrite: string | null = null;

export function activeJobId(): string | null {
  return activeWrite;
}

export function getJob(id: string): JobRecord | null {
  return jobs.get(id) ?? null;
}

export function startApplyJob(
  runner: (report: (stage: string, progress: number) => void) => Promise<ApplyResult>,
): JobRecord {
  if (activeWrite) {
    throw new AppError("WRITE_IN_PROGRESS", "Another write is already running.", {
      status: 409,
      hint: "Wait for the current apply to finish before starting another. Two concurrent writes would make the result ambiguous.",
      details: { job_id: activeWrite },
    });
  }
  const job: JobRecord = {
    id: `j_${randomBytes(8).toString("hex")}`,
    kind: "apply",
    state: "queued",
    stage: "queued",
    progress: 0,
    created_at: Date.now(),
    started_at: null,
    finished_at: null,
    stages: [],
  };
  jobs.set(job.id, job);
  activeWrite = job.id;

  const report = (stage: string, progress: number): void => {
    job.state = "running";
    job.stage = stage;
    job.progress = Math.max(job.progress, Math.min(100, progress));
    if (job.started_at === null) job.started_at = Date.now();
    const last = job.stages[job.stages.length - 1];
    if (!last || last.name !== stage) job.stages.push({ name: stage, at: Date.now() });
  };

  void (async () => {
    try {
      report("starting", 2);
      job.result = await runner(report);
      job.state = "done";
      job.stage = "done";
      job.progress = 100;
      job.finished_at = Date.now();
    } catch (error) {
      job.state = "error";
      job.stage = "failed";
      job.finished_at = Date.now();
      if (error instanceof AppError) {
        job.error = {
          code: error.code,
          message: error.message,
          hint: error.hint,
          details: error.details,
        };
      } else {
        job.error = {
          code: "INTERNAL",
          message: "The write failed unexpectedly.",
          hint: "Nothing may have been written. Reload the session and check Backups before retrying.",
          details: (error as Error).message,
        };
      }
    } finally {
      if (activeWrite === job.id) activeWrite = null;
      prune();
    }
  })();

  return job;
}

function prune(): void {
  const cutoff = Date.now() - 60 * 60 * 1000;
  for (const [id, job] of jobs) {
    if (job.finished_at && job.finished_at < cutoff) jobs.delete(id);
  }
  if (jobs.size > 100) {
    const finished = [...jobs.values()]
      .filter((job) => job.finished_at !== null)
      .sort((a, b) => (a.finished_at ?? 0) - (b.finished_at ?? 0));
    for (const job of finished.slice(0, jobs.size - 80)) jobs.delete(job.id);
  }
}

export function jobIssues(job: JobRecord): Issue[] {
  const details = job.error?.details as { issues?: Issue[] } | undefined;
  return details?.issues ?? [];
}
