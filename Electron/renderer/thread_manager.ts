/**
 * Tracks renderer workers and coordinates their shutdown independently of the UI thread.
 * @module
 */
/** Worker lifecycle record retained by ThreadManager. */
interface ThreadEntry {
  /** Worker controlled by this registry entry. */
  worker: Worker;
  /** Shared in-progress stop operation, if shutdown was requested. */
  stopping: Promise<void> | null;
  /** Rejects the stop operation if the worker fails before acknowledging shutdown. */
  reject?: (error: Error) => void;
}

/** Tracks renderer Web Workers and coordinates their shutdown; workers run independently of the UI thread. */
export class ThreadManager {
  /** Registered workers by their unique diagnostic name. */
  private readonly threads = new Map<string, ThreadEntry>();
  /** Prevents new workers from being registered after shutdown begins. */
  private closing = false;
  /** Worker failures retained until stopAll reports aggregate shutdown status. */
  private readonly failures: Error[] = [];

  /** Creates an empty registry. @param onChange Receives the running worker names whenever registry membership changes. */
  constructor(private readonly onChange: (names: string[]) => void) {}

  /** Registers a worker and observes failures. @param name Unique diagnostic name. @param worker Worker to manage. @returns The same worker for convenient assignment. @throws If shutdown began or the name is already registered. @sideEffects Starts tracking worker errors and reports registry changes; does not wait for worker readiness. */
  spawn(name: string, worker: Worker): Worker {
    if (this.closing) throw new Error('Cannot spawn a thread while shutting down.');
    if (this.threads.has(name)) throw new Error(`Thread already registered: ${name}`);
    const entry: ThreadEntry = { worker, stopping: null };
    this.threads.set(name, entry);
    this.onChange(this.runningNames());
    worker.addEventListener('error', (event) => {
      const error = new Error(`Thread ${name} failed: ${event.message}`);
      this.failures.push(error);
      console.error(error.message);
      if (entry.reject) entry.reject(error);
      worker.terminate();
      this.threads.delete(name);
      this.onChange(this.runningNames());
    });
    return worker;
  }

  /** Lists names of workers still registered as running. @returns Snapshot of registered worker names. */
  runningNames(): string[] {
    return [...this.threads.keys()];
  }

  /** Requests one worker to shut down and waits for its stopped acknowledgement. @param name Registered worker name. @returns Promise resolved after termination, or immediately if absent; concurrent callers share the same promise. @sideEffects Posts shutdown to the worker and removes it after acknowledgement. */
  stop(name: string): Promise<void> {
    const entry = this.threads.get(name);
    if (!entry) return Promise.resolve();
    if (entry.stopping) return entry.stopping;
    entry.stopping = new Promise<void>((resolve, reject) => {
      entry.reject = reject;
      /** Handles this worker's stopped acknowledgement and terminates it. @param data Worker message event. */
      entry.worker.addEventListener('message', function stopped({ data }: MessageEvent) {
        if (data.type !== 'stopped') return;
        entry.worker.removeEventListener('message', stopped);
        entry.worker.terminate();
        resolve();
      });
      entry.worker.postMessage({ type: 'shutdown' });
    }).then(() => {
      this.threads.delete(name);
      this.onChange(this.runningNames());
    });
    return entry.stopping;
  }

  /** Stops every registered worker concurrently and reports collected failures after all settle. @returns Promise resolved when shutdown finishes, or rejected with an AggregateError if any worker failed. @sideEffects Marks the manager closed and awaits worker acknowledgements; only shutdown explicitly waits on workers. */
  async stopAll(): Promise<void> {
    this.closing = true;
    const results = await Promise.allSettled(this.runningNames().map((name) => this.stop(name)));
    for (const result of results) {
      if (result.status === 'rejected' && !this.failures.includes(result.reason))
        this.failures.push(result.reason as Error);
    }
    if (this.failures.length) throw new AggregateError(this.failures, 'Renderer threads did not all stop cleanly.');
  }
}
