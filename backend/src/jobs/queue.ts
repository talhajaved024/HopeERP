import { randomUUID } from "node:crypto";
import { Queue, Worker, type ConnectionOptions, type Job } from "bullmq";
import type { JobState, JobStatus } from "@hope/shared";
import { getEnv } from "../config/env";
import { logger } from "../lib/logger";
import { withoutBoundValues } from "../lib/safe-error";

/**
 * Background jobs (docs/02-backend.md §9): PDFs, email and other slow work never run on the
 * request path. With VALKEY_URL set, jobs go to BullMQ and are executed by the separate worker
 * process (`src/worker.ts`). Without it (tests, minimal local development) they run in this
 * process right after the request, with the same processors.
 */
export const QUEUES = ["receipts", "email", "images", "videos", "whatsapp", "reports", "maintenance", "imports"] as const;
export type QueueName = (typeof QUEUES)[number];

export interface JobContext {
  id: string;
  /** 1 for the first run. */
  attempt: number;
  progress(percent: number): Promise<void>;
}

export type Processor<Data = unknown, Result = unknown> = (data: Data, ctx: JobContext) => Promise<Result>;

export interface EnqueueOptions {
  /** User who may poll the job at GET /jobs/:id. Null = nobody (system jobs). */
  ownerId: string | null;
  /** Drop the job (and its payload) as soon as it succeeds — for payloads carrying secrets. */
  discardOnComplete?: boolean;
}

interface Envelope<Data> {
  ownerId: string | null;
  payload: Data;
}

export interface OwnedJobStatus extends JobStatus {
  ownerId: string | null;
}

/** Runs of a job before it is given up. */
export const JOB_ATTEMPTS = 5;
/** Converting one video already keeps two processor cores busy, so they are taken one at a time. The WhatsApp service asks for the same. */
const CONCURRENCY: Partial<Record<QueueName, number>> = { videos: 1, whatsapp: 1 };
const PUBLIC_FAILURE = "The job could not be completed";

const processors = new Map<QueueName, Processor>();

export function registerProcessor<Data, Result>(queue: QueueName, processor: Processor<Data, Result>): void {
  processors.set(queue, processor as Processor);
}

async function loadProcessors(): Promise<void> {
  if (processors.size > 0) return;
  // Dynamic: the processors import services, which import this module.
  const { registerAllProcessors } = await import("./processors");
  registerAllProcessors();
}

const publicId = (queue: QueueName, id: string) => `${queue}.${id}`;

function parsePublicId(id: string): { queue: QueueName; id: string } | undefined {
  const dot = id.indexOf(".");
  const queue = id.slice(0, dot) as QueueName;
  return dot > 0 && QUEUES.includes(queue) ? { queue, id: id.slice(dot + 1) } : undefined;
}

// ---------- In-process driver (no Valkey) -----------------------------

const inlineJobs = new Map<string, OwnedJobStatus>();
const inlinePending = new Set<Promise<void>>();
const INLINE_HISTORY = 500;

function enqueueInline<Data>(queue: QueueName, data: Data, options: EnqueueOptions): string {
  const id = publicId(queue, randomUUID());
  const status: OwnedJobStatus = { id, state: "waiting", progress: 0, ownerId: options.ownerId };
  inlineJobs.set(id, status);
  if (inlineJobs.size > INLINE_HISTORY) {
    const oldest = inlineJobs.keys().next().value;
    if (oldest !== undefined) inlineJobs.delete(oldest);
  }

  const run = (async () => {
    await new Promise((resolve) => setImmediate(resolve));
    await inlineGate;
    await loadProcessors();
    const processor = processors.get(queue);
    for (let attempt = 1; attempt <= JOB_ATTEMPTS; attempt++) {
      status.state = "active";
      try {
        if (!processor) throw new Error(`No processor registered for queue "${queue}"`);
        status.result = await processor(data, {
          id,
          attempt,
          progress: async (percent) => void (status.progress = percent),
        });
        status.state = "completed";
        status.progress = 100;
        if (options.discardOnComplete) inlineJobs.delete(id);
        return;
      } catch (err) {
        if (attempt === JOB_ATTEMPTS) {
          status.state = "failed";
          status.error = PUBLIC_FAILURE;
          logger.error({ err, queue, jobId: id, alert: "job-dead-letter" }, "job failed permanently");
        }
      }
    }
  })().finally(() => inlinePending.delete(run));
  inlinePending.add(run);
  return id;
}

let inlineGate: Promise<void> | undefined;

/**
 * Tests only: in-process jobs queued from now on wait until the returned function is called,
 * which lets a test observe the "queued but not yet processed" state deterministically.
 */
export function holdJobs(): () => void {
  let release: () => void = () => undefined;
  inlineGate = new Promise<void>((resolve) => {
    release = resolve;
  });
  return () => {
    inlineGate = undefined;
    release();
  };
}

/** Waits for in-process jobs (and any jobs they enqueue). Tests only; a no-op with Valkey. */
export async function drainJobs(): Promise<void> {
  while (inlinePending.size > 0) await Promise.all([...inlinePending]);
}

// ---------- BullMQ driver ---------------------------------------------

const DEAD_LETTER = "dead-letter";
const queues = new Map<string, Queue>();
const workers: Worker[] = [];

function connection(): ConnectionOptions {
  // BullMQ blocks on the connection, so retries per request must be unlimited.
  return { url: getEnv().valkeyUrl, maxRetriesPerRequest: null };
}

function bullQueue(name: string): Queue {
  let queue = queues.get(name);
  if (!queue) {
    queue = new Queue(name, {
      connection: connection(),
      prefix: "hope:jobs",
      defaultJobOptions: {
        attempts: JOB_ATTEMPTS,
        backoff: { type: "exponential", delay: 30_000 },
        removeOnComplete: { age: 86_400, count: 1000 },
        removeOnFail: { age: 7 * 86_400 },
      },
    });
    queue.on("error", (err) => logger.warn({ err: err.message, queue: name }, "queue connection error"));
    queues.set(name, queue);
  }
  return queue;
}

const BULL_STATES: Record<string, JobState> = {
  completed: "completed",
  failed: "failed",
  active: "active",
};

async function bullStatus(queue: QueueName, id: string): Promise<OwnedJobStatus | undefined> {
  const job = (await bullQueue(queue).getJob(id)) as Job<Envelope<unknown>> | undefined;
  if (!job) return undefined;
  const state = BULL_STATES[await job.getState()] ?? "waiting";
  return {
    id: publicId(queue, id),
    state,
    progress: typeof job.progress === "number" ? job.progress : state === "completed" ? 100 : 0,
    ownerId: job.data.ownerId,
    ...(state === "completed" ? { result: job.returnvalue as unknown } : {}),
    ...(state === "failed" ? { error: PUBLIC_FAILURE } : {}),
  };
}

/** Starts a BullMQ worker per registered processor. Called only by `src/worker.ts`. */
export async function startWorkers(concurrency = 4): Promise<void> {
  await loadProcessors();
  for (const [queue, processor] of processors) {
    const worker = new Worker<Envelope<unknown>>(
      queue,
      async (job) => {
        try {
          return await processor(job.data.payload, {
            id: publicId(queue, job.id ?? ""),
            attempt: job.attemptsMade + 1,
            progress: async (percent) => void (await job.updateProgress(percent)),
          });
        } catch (err) {
          // BullMQ keeps a failed job's message and stack in Valkey for a week: a failed query
          // must not put its bound values there (security assessment SEC-004).
          throw withoutBoundValues(err);
        }
      },
      { connection: connection(), prefix: "hope:jobs", concurrency: CONCURRENCY[queue] ?? concurrency },
    );
    worker.on("failed", (job, err) => {
      const final = !job || job.attemptsMade >= (job.opts.attempts ?? 1);
      logger[final ? "error" : "warn"](
        { err, queue, jobId: job?.id, attempt: job?.attemptsMade, ...(final ? { alert: "job-dead-letter" } : {}) },
        final ? "job failed permanently" : "job attempt failed; will retry",
      );
      // Payloads can carry secrets (reset links), so the dead-letter entry is a reference only.
      if (final && job) {
        void bullQueue(DEAD_LETTER)
          .add(queue, { queue, jobId: job.id, failedAt: new Date().toISOString() }, { attempts: 1 })
          .catch((e: unknown) => logger.error({ err: e }, "could not record dead-letter entry"));
      }
    });
    worker.on("error", (err) => logger.warn({ err: err.message, queue }, "worker connection error"));
    workers.push(worker);
  }
}

/** Graceful shutdown: workers finish their current job, then connections close. */
export async function closeQueues(): Promise<void> {
  for (const timer of inlineTimers.splice(0)) clearInterval(timer);
  await Promise.all(workers.splice(0).map((worker) => worker.close()));
  await Promise.all([...queues.values()].map((queue) => queue.close()));
  queues.clear();
}

// ---------- Public API ------------------------------------------------

export function usesWorkerProcess(): boolean {
  return getEnv().valkeyUrl !== undefined;
}

/** Adds a job and returns its public id (`<queue>.<id>`). */
export async function enqueue<Data>(queue: QueueName, data: Data, options: EnqueueOptions): Promise<string> {
  if (!usesWorkerProcess()) return enqueueInline(queue, data, options);
  const envelope: Envelope<Data> = { ownerId: options.ownerId, payload: data };
  const job = await bullQueue(queue).add(queue, envelope, {
    ...(options.discardOnComplete ? { removeOnComplete: true } : {}),
  });
  if (!job.id) throw new Error("Queue returned a job without an id");
  return publicId(queue, job.id);
}

const inlineTimers: NodeJS.Timeout[] = [];

/**
 * Runs a job now and then every `everyMs` (e.g. the dashboard refresh every 10 minutes).
 * Idempotent: with Valkey the schedule is keyed by `id`, so several API instances do not
 * multiply it. Called once at API start-up, never from tests.
 */
export async function scheduleRepeating<Data>(queue: QueueName, id: string, everyMs: number, data: Data): Promise<void> {
  const options: EnqueueOptions = { ownerId: null, discardOnComplete: true };
  if (!usesWorkerProcess()) {
    enqueueInline(queue, data, options);
    const timer = setInterval(() => void enqueueInline(queue, data, options), everyMs);
    timer.unref();
    inlineTimers.push(timer);
    return;
  }
  const envelope: Envelope<Data> = { ownerId: null, payload: data };
  await bullQueue(queue).upsertJobScheduler(
    id,
    { every: everyMs },
    { name: queue, data: envelope, opts: { removeOnComplete: true, removeOnFail: { age: 86_400 } } },
  );
}

export async function getJobStatus(id: string): Promise<OwnedJobStatus | undefined> {
  const parsed = parsePublicId(id);
  if (!parsed) return undefined;
  if (!usesWorkerProcess()) return inlineJobs.get(id);
  return bullStatus(parsed.queue, parsed.id);
}
