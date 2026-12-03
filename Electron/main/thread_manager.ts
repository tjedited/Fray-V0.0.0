/**
 * Manages Main's named worker threads and tracks their exit events.
 * Callers can inspect active workers and coordinate their termination during shutdown.
 * @module
 */
import { Worker, type WorkerOptions } from 'node:worker_threads';
import * as log from './log_manager';

/** State retained for each named worker until its exit event is observed. */
interface ThreadEntry {
    /** Worker handle used for termination. */
    worker: Worker;
    /** Resolves to the worker's exit code when it stops. */
    exit: Promise<number>;
}

/** Owns named worker threads and tracks their completion for coordinated shutdown. */
export class ThreadManager {
    /** Active workers indexed by their unique logical names. */
    private readonly threads = new Map<string, ThreadEntry>();

    /** Start and register a worker; returns immediately without waiting for its work.
     * @param name Unique name used to find and report the worker.
     * @param filename Script path executed by the worker.
     * @param workerData Optional structured-clone data passed at startup.
     * @param transferList Transferable objects moved into the worker.
     * @returns The started worker handle.
     * @throws If another active worker already uses the name.
     */
    spawn(name: string, filename: string, workerData?: unknown, transferList: WorkerOptions['transferList'] = []): Worker {
        if (this.threads.has(name)) throw new Error(`Thread already registered: ${name}`);
        const worker = new Worker(filename, { workerData, transferList });
        /** Tracks worker exit independently of the caller; resolving happens only on the exit event.
         * @param resolve Completes the stored exit promise with the worker's exit code.
         */
        const exit = new Promise<number>((resolve) => {
            /** Log worker errors locally; the exit promise is resolved by the exit event.
             * @param err Error reported by the worker runtime.
             */
            worker.on('error', (err: Error) => log.electronError('Thread %s failed: %s', name, err.message));
            /** Remove this worker from active state and resolve its tracked exit promise.
             * @param code Worker exit status.
             */
            worker.once('exit', (code) => {
                this.threads.delete(name);
                if (code !== 0) log.electronError('Thread %s exited with code %d.', name, code);
                resolve(code);
            });
        });
        this.threads.set(name, { worker, exit });
        return worker;
    }

    /** List names of workers still registered as active.
     * @returns Active worker names in map insertion order.
     */
    runningNames(): string[] {
        return [...this.threads.keys()];
    }

    /** Wait for the named active workers to exit; missing names are ignored.
     * @param names Worker names whose recorded exit promises should settle.
     * @returns A promise that resolves after all present workers exit.
     */
    async wait(names: string[]): Promise<void> {
        await Promise.all(names.map((name) => this.threads.get(name)?.exit));
    }

    /** Request termination of named active workers and wait for those requests to settle.
     * @param names Worker names to terminate; missing names are ignored.
     * @returns A promise that resolves after the termination requests complete.
     */
    async terminate(names: string[]): Promise<void> {
        await Promise.all(names.map((name) => this.threads.get(name)?.worker.terminate()));
    }
}
