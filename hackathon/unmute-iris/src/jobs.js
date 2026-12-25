// In-memory job store. Holds only status and the scope-checked result, never the video bytes.
import { randomUUID } from "node:crypto";

export function createJobStore({ now = Date.now, ttlMs = 10 * 60 * 1000, maxJobs = 1000 } = {}) {
  const jobs = new Map();

  function prune() {
    for (const [id, job] of jobs) {
      if (now() - job.updatedAt > ttlMs) jobs.delete(id);
    }
  }

  return {
    create() {
      prune();
      if (jobs.size >= maxJobs) return null;
      const id = randomUUID();
      jobs.set(id, { id, status: "queued", result: null, error: null, updatedAt: now() });
      return id;
    },
    update(id, patch) {
      const job = jobs.get(id);
      if (!job) return false;
      Object.assign(job, patch, { updatedAt: now() });
      return true;
    },
    get(id) {
      prune();
      const job = jobs.get(id);
      if (!job) return null;
      return { id: job.id, status: job.status, result: job.result, error: job.error };
    },
    size() {
      return jobs.size;
    },
  };
}
