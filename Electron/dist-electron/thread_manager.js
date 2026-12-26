"use strict";
Object.defineProperty(exports, Symbol.toStringTag, { value: "Module" });
const node_worker_threads = require("node:worker_threads");
const log_functions = require("./log_functions.js");
class ThreadManager {
  /** Active workers indexed by their unique logical names. */
  threads = /* @__PURE__ */ new Map();
  /**
   * Starts and registers a worker without waiting for its work.
   * Callers need an independently running local worker and a way to track its eventual exit.
   * The manager creates the worker, logs errors and nonzero exits, and removes its name on exit,
   * like adding a staff member to a roster until they sign out. This does not confirm that any
   * message was received or executed. See {@link ThreadManager.wait} for observing local exits.
   * @param name Unique name used to find and report the worker; it is reusable after its exit event.
   * @param filename Script path executed by the Node worker.
   * @param workerData Optional data passed to the worker using Node's structured-clone rules.
   * @param transferList Transferable objects passed to the worker; defaults to an empty list.
   * @returns The worker handle immediately after local registration, not a completion result.
   * @throws If the name is already registered or Node cannot construct the worker.
   */
  spawn(name, filename, workerData, transferList = []) {
    if (this.threads.has(name)) throw new Error(`Thread already registered: ${name}`);
    const worker = new node_worker_threads.Worker(filename, { workerData, transferList });
    const exit = new Promise((resolve) => {
      worker.on("error", (err) => log_functions.electronError("Thread %s failed: %s", name, err.message));
      worker.once("exit", (code) => {
        this.threads.delete(name);
        if (code !== 0) log_functions.electronError("Thread %s exited with code %d.", name, code);
        resolve(code);
      });
    });
    this.threads.set(name, { worker, exit });
    return worker;
  }
  /**
   * Lists names still registered in the local worker roster.
   * Callers can inspect which exit events have not yet removed their entries.
   * This returns a snapshot of the map keys, like reading the current staff roster.
   * See {@link ThreadManager.spawn} for registration.
   * @returns Registered names in map insertion order, including a worker whose exit event has not yet been observed.
   */
  runningNames() {
    return [...this.threads.keys()];
  }
  /**
   * Waits for the named registered workers to emit their exit events.
   * Shutdown can observe local worker completion without waiting for a different process to reply.
   * The method captures the currently registered exit promises and waits for all of them, like waiting
   * for the listed staff to sign out. Missing names are ignored; workers registered later are not included.
   * There is no timeout, and nonzero exit codes are logged rather than returned.
   * See {@link ThreadManager.terminate} for forced local termination.
   * @param names Worker names to observe; missing names are ignored.
   * @returns A promise that resolves after all workers present when called have emitted exit.
   */
  async wait(names) {
    await Promise.all(names.map((name) => this.threads.get(name)?.exit));
  }
  /**
   * Requests termination of the named registered workers and waits for those requests.
   * A caller may need a forced local shutdown when workers do not exit on their own.
   * The method calls Node's termination operation for each present name, like dismissing the listed
   * staff rather than waiting for them to finish their work. Missing names are ignored.
   * A termination failure rejects the returned promise; this method supplies no timeout.
   * See {@link ThreadManager.wait} for observing natural exits.
   * @param names Worker names to terminate; missing names are ignored.
   * @returns A promise that resolves after all requested terminations complete, or rejects if one fails.
   */
  async terminate(names) {
    await Promise.all(names.map((name) => this.threads.get(name)?.worker.terminate()));
  }
}
exports.ThreadManager = ThreadManager;
//# sourceMappingURL=thread_manager.js.map
