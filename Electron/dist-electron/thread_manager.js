"use strict";
Object.defineProperty(exports, Symbol.toStringTag, { value: "Module" });
const node_worker_threads = require("node:worker_threads");
const log_manager = require("./log_manager.js");
class ThreadManager {
  /** Active workers indexed by their unique logical names. */
  threads = /* @__PURE__ */ new Map();
  /** Start and register a worker; returns immediately without waiting for its work.
   * @param name Unique name used to find and report the worker.
   * @param filename Script path executed by the worker.
   * @param workerData Optional structured-clone data passed at startup.
   * @param transferList Transferable objects moved into the worker.
   * @returns The started worker handle.
   * @throws If another active worker already uses the name.
   */
  spawn(name, filename, workerData, transferList = []) {
    if (this.threads.has(name)) throw new Error(`Thread already registered: ${name}`);
    const worker = new node_worker_threads.Worker(filename, { workerData, transferList });
    const exit = new Promise((resolve) => {
      worker.on("error", (err) => log_manager.electronError("Thread %s failed: %s", name, err.message));
      worker.once("exit", (code) => {
        this.threads.delete(name);
        if (code !== 0) log_manager.electronError("Thread %s exited with code %d.", name, code);
        resolve(code);
      });
    });
    this.threads.set(name, { worker, exit });
    return worker;
  }
  /** List names of workers still registered as active.
   * @returns Active worker names in map insertion order.
   */
  runningNames() {
    return [...this.threads.keys()];
  }
  /** Wait for the named active workers to exit; missing names are ignored.
   * @param names Worker names whose recorded exit promises should settle.
   * @returns A promise that resolves after all present workers exit.
   */
  async wait(names) {
    await Promise.all(names.map((name) => this.threads.get(name)?.exit));
  }
  /** Request termination of named active workers and wait for those requests to settle.
   * @param names Worker names to terminate; missing names are ignored.
   * @returns A promise that resolves after the termination requests complete.
   */
  async terminate(names) {
    await Promise.all(names.map((name) => this.threads.get(name)?.worker.terminate()));
  }
}
exports.ThreadManager = ThreadManager;
//# sourceMappingURL=thread_manager.js.map
