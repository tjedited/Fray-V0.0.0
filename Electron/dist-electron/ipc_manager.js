"use strict";
Object.defineProperty(exports, Symbol.toStringTag, { value: "Module" });
const net = require("node:net");
const path = require("node:path");
const node_events = require("node:events");
const node_worker_threads = require("node:worker_threads");
const log_functions = require("./log_functions.js");
const message = require("./message.js");
const thread_manager = require("./thread_manager.js");
function _interopNamespaceDefault(e) {
  const n = Object.create(null, { [Symbol.toStringTag]: { value: "Module" } });
  if (e) {
    for (const k in e) {
      if (k !== "default") {
        const d = Object.getOwnPropertyDescriptor(e, k);
        Object.defineProperty(n, k, d.get ? d : {
          enumerable: true,
          get: () => e[k]
        });
      }
    }
  }
  n.default = e;
  return Object.freeze(n);
}
const net__namespace = /* @__PURE__ */ _interopNamespaceDefault(net);
const path__namespace = /* @__PURE__ */ _interopNamespaceDefault(path);
class TCPClient {
  /**
   * Create the client and immediately begin connecting to the configured endpoint.
   * @param host Hostname or IP address to connect to.
   * @param port TCP port to connect to.
   * @param timeoutMs Maximum initial connection-retry window in milliseconds.
   * @param retryDelayMs Delay between refused-connection retries in milliseconds.
   * @param handlers Optional callbacks invoked synchronously by socket event handlers.
   * @returns Nothing; connection attempts proceed asynchronously on the network worker's event loop.
   */
  constructor(host, port, timeoutMs = 1e4, retryDelayMs = 500, handlers = {}) {
    this.host = host;
    this.port = port;
    this.timeoutMs = timeoutMs;
    this.retryDelayMs = retryDelayMs;
    this.onFrame = handlers.onFrame;
    this.onConnect = handlers.onConnect;
    this.onClose = handlers.onClose;
    this.onError = handlers.onError;
    this.client.on("data", (data) => {
      let offset = 0;
      while (offset < data.length) {
        if (!this.frame) {
          const count2 = Math.min(message.PREFIX_SIZE - this.prefixBytes, data.length - offset);
          data.copy(this.prefixBuffer, this.prefixBytes, offset, offset + count2);
          this.prefixBytes += count2;
          offset += count2;
          if (this.prefixBytes < message.PREFIX_SIZE) break;
          let prefix;
          try {
            prefix = message.decodePrefix(this.prefixBuffer);
          } catch (err) {
            log_functions.electronError("Invalid message prefix: %s", err.message);
            this.client.destroy();
            return;
          }
          this.frame = Buffer.allocUnsafeSlow(message.PREFIX_SIZE + prefix.length);
          this.prefixBuffer.copy(this.frame);
          this.frameBytes = message.PREFIX_SIZE;
        }
        const count = Math.min(this.frame.length - this.frameBytes, data.length - offset);
        data.copy(this.frame, this.frameBytes, offset, offset + count);
        this.frameBytes += count;
        offset += count;
        if (this.frameBytes < this.frame.length) break;
        const frame = this.frame;
        this.frame = null;
        this.prefixBytes = 0;
        if (this.onFrame) this.onFrame(frame);
      }
    });
    this.client.on("close", () => {
      if (this.prefixBytes || this.frame)
        log_functions.electronError("Connection closed with an incomplete message frame.");
      const wasConnected = this.connected;
      this.connected = false;
      if (wasConnected || !this.retryTimer) log_functions.electronInfo("Connection closed");
      if (!this.retryTimer) this.finish();
    });
    this.client.on("error", (err) => {
      if (err.code === "ECONNREFUSED" && !this.connected && !this.stopping) {
        if (Date.now() - this.startTime < this.timeoutMs) {
          this.retryTimer = setTimeout(() => {
            this.retryTimer = null;
            if (!this.stopping) this.tryConnect();
          }, this.retryDelayMs);
        } else {
          log_functions.electronError(`TCP Client Error: Connection refused, timed out after ${this.timeoutMs}ms`);
          if (this.onError) this.onError(err.message);
          this.client.destroy();
        }
      } else {
        log_functions.electronError("TCP Client Error: %s", err.message);
        if (this.onError) this.onError(err.message);
        this.client.destroy();
      }
    });
    this.client.on("connect", () => {
      this.connected = true;
      log_functions.electronInfo(`Connected to TCP server on ${this.port}`);
      if (this.onConnect) this.onConnect();
    });
    this.tryConnect();
  }
  /** Underlying Node socket, exposed for worker-level invalid-frame teardown. */
  client = new net__namespace.Socket();
  /** True only while the socket has an active TCP connection. */
  connected = false;
  /** Wall-clock start used to bound initial connection retries. */
  startTime = Date.now();
  /** Accumulates a prefix when the stream delivers it in partial chunks. */
  prefixBuffer = Buffer.alloc(message.PREFIX_SIZE);
  /** Number of prefix bytes currently accumulated. */
  prefixBytes = 0;
  /** In-progress complete frame, allocated only after its prefix is validated. */
  frame = null;
  /** Number of bytes currently accumulated in the in-progress frame. */
  frameBytes = 0;
  /** Callback invoked with each complete frame reconstructed from TCP data. */
  onFrame;
  /** Callback invoked when the TCP socket connects. */
  onConnect;
  /** Callback invoked once the client finishes closing. */
  onClose;
  /** Callback invoked with a socket or connection error message. */
  onError;
  /** Prevents retry scheduling after close has been requested. */
  stopping = false;
  /** Guards the close callback against duplicate socket events. */
  finished = false;
  /** Pending timer for an initial connection-retry attempt. */
  retryTimer = null;
  /** Start a TCP connection attempt; completion is reported asynchronously.
   * @returns Nothing; socket events report success or failure.
   */
  tryConnect() {
    this.client.connect(this.port, this.host);
  }
  /** Write a complete Fray frame to the connected Engine socket.
   * @param frame Complete encoded frame bytes.
   * @returns Nothing; does not wait for the remote process to handle the frame.
   * @throws If the client is not connected.
   */
  send(frame) {
    if (!this.connected) throw new Error("Cannot send: TCP client is not connected.");
    this.client.write(frame);
  }
  /** Stop retries and close the socket, invoking the close callback when finished.
   * @returns Nothing; socket shutdown completes asynchronously.
   */
  close() {
    log_functions.electronInfo("Client connection ending.");
    this.stopping = true;
    if (this.retryTimer) clearTimeout(this.retryTimer);
    this.retryTimer = null;
    if (this.connected) this.client.end();
    else {
      this.client.destroy();
      this.finish();
    }
  }
  /** Invoke the optional close callback no more than once.
   * @returns Nothing; callback exceptions propagate from the socket event handler.
   */
  finish() {
    if (this.finished) return;
    this.finished = true;
    if (this.onClose) this.onClose();
  }
}
class IPCManager extends node_events.EventEmitter {
  /** Start router and network workers and bridge their messages into Main.
   * @param host Engine TCP hostname or address.
   * @param port Engine TCP listening port.
   * @param threads Worker manager used to own and stop these threads.
   * @returns Nothing; startup and connection happen asynchronously.
   */
  constructor(host, port, threads = new thread_manager.ThreadManager()) {
    super();
    this.threads = threads;
    const { port1, port2 } = new node_worker_threads.MessageChannel();
    this.router = threads.spawn(
      "electron-messages",
      path__namespace.join(__dirname, "message_worker.js"),
      { port: port1 },
      [port1]
    );
    let heartbeat = 0;
    const beat = () => this.router.postMessage({ type: "heartbeat", heartbeat: ++heartbeat });
    beat();
    this.heartbeatTimer = setInterval(beat, 1e3);
    this.heartbeatTimer.unref();
    this.network = threads.spawn(
      "network",
      path__namespace.join(__dirname, "network_worker.js"),
      { host, port, routerPort: port2 },
      [port2]
    );
    this.network.on("message", (event) => {
      if (event.type === "error") {
        log_functions.electronError("Network thread: %s", event.message);
      }
    });
    this.router.on("message", (event) => {
      if (event.type === "message") {
        const frame = Buffer.from(event.frame);
        this.emit("message", {
          prefix: event.prefix,
          header: event.header,
          payload: frame.subarray(message.PREFIX_SIZE + event.prefix.headerLength)
        });
      } else if (event.type === "forward") {
        if (event.destination === "engine") {
          if (!this.closing && this.network.threadId !== -1)
            this.network.postMessage({ type: "send", frame: Buffer.from(event.frame) });
          else if (!this.closing) log_functions.electronError("Cannot forward frame: network thread is not available.");
        } else {
          this.emit("renderer-frame", event.frame, event.broadcast === true, event.id);
        }
      } else if (event.type === "peer-ready") {
        this.emit("peer-ready", event.kind, event.id ?? 0);
      } else if (event.type === "peer-unavailable") {
        this.emit("peer-unavailable", event.kind, event.id ?? 0);
      } else if (event.type === "network-connected") {
        this.connected = true;
        this.emit("connected");
      } else if (event.type === "network-disconnected") {
        this.connected = false;
        this.emit("disconnected");
      } else if (event.type === "log") {
        if (event.level === "warn") log_functions.electronWarn("Message thread: %s", event.message);
        else if (event.logOnly) log_functions.electronLogOnlyInfo("Message thread: %s", event.message);
        else log_functions.electronInfo("Message thread: %s", event.message);
      } else if (event.type === "error") {
        log_functions.electronError("Message thread: %s", event.message);
      }
    });
    const workers = [["network", this.network], ["electron-messages", this.router]];
    for (const [name, worker] of workers) {
      worker.on("exit", () => {
        if (!this.closing) {
          if (name === "network") {
            this.connected = false;
            this.router.postMessage({ type: "network-ended" });
            log_functions.electronWarn("Network thread stopped; Main and Renderer routing remains available.");
          } else {
            log_functions.electronWarn("Thread %s stopped; closing IPC.", name);
            void this.close();
          }
        }
      });
    }
  }
  /** Whether the network worker has reported an active Engine connection. */
  connected = false;
  /** Prevents new frame submissions once coordinated shutdown begins. */
  closing = false;
  /** Cached shutdown operation so repeated close calls share its completion. */
  closePromise = null;
  /** Worker that routes frames and owns readiness and outgoing queues. */
  router;
  /** Worker that owns the TCP client and streams frames to/from the Engine. */
  network;
  /** Timer that reports Main liveness to the router worker. */
  heartbeatTimer;
  /** Hand a frame to the router thread; return immediately while it routes or queues the frame.
   * @param frame Complete encoded frame to route.
   * @returns Nothing; no delivery acknowledgement is returned.
   * @throws If IPC shutdown has begun.
   */
  send(frame) {
    if (this.closing) throw new Error("Cannot send: IPC is closing.");
    const bytes = Uint8Array.from(frame);
    this.router.postMessage({ type: "frame", source: "local", frame: bytes.buffer }, [bytes.buffer]);
  }
  /** Tell the router that a neighbor is unavailable so later frames can be queued again.
   * @param kind ProcessKind of the neighbor whose readiness was lost.
   * @param id Instance ID of the neighbor.
   * @returns Nothing; the state change is posted asynchronously to the router worker.
   */
  markNotReady(kind, id = 0) {
    if (!this.closing) this.router.postMessage({ type: "not-ready", kind, id });
  }
  /** Remove a closed neighbor and discard its queued frames. @param kind Process kind. @param id Instance ID. @returns Nothing. */
  forgetNeighbor(kind, id) {
    if (!this.closing) this.router.postMessage({ type: "forget-neighbor", kind, id });
  }
  /** Submit a renderer-originated frame to the router worker without waiting for delivery.
   * @param frame Complete encoded frame bytes from the renderer.
   * @returns Nothing; routing and any Engine forwarding are asynchronous.
   * @throws If IPC shutdown has begun.
   */
  routeRendererFrame(frame) {
    if (this.closing) throw new Error("Cannot route frame: IPC is closing.");
    const bytes = Uint8Array.from(frame);
    this.router.postMessage({ type: "frame", frame: bytes.buffer }, [bytes.buffer]);
  }
  /** Begin idempotent worker shutdown, optionally sending a final Engine frame.
   * @param finalFrame Optional final frame sent only if the network is connected.
   * @returns Promise that settles when workers stop or are force-terminated.
   */
  close(finalFrame = null) {
    if (this.closePromise) return this.closePromise;
    this.closing = true;
    clearInterval(this.heartbeatTimer);
    this.closePromise = this.stop(finalFrame);
    return this.closePromise;
  }
  /** Ask both workers to stop, wait at most one second, then terminate any remaining workers.
   * @param finalFrame Optional frame for the connected Engine before shutdown.
   * @returns Promise that settles after worker shutdown and connection-state notification.
   */
  async stop(finalFrame) {
    this.network.postMessage({ type: "shutdown", frame: this.connected ? finalFrame : null });
    this.router.postMessage({ type: "shutdown" });
    let timer;
    const timeout = new Promise((resolve) => {
      timer = setTimeout(() => resolve(false), 1e3);
    });
    const names = ["network", "electron-messages"];
    const stopped = await Promise.race([this.threads.wait(names).then(() => true), timeout]);
    clearTimeout(timer);
    if (!stopped) {
      log_functions.electronWarn(
        "Waiting on threads: %s; terminating.",
        this.threads.runningNames().filter((name) => names.includes(name)).join(", ")
      );
      await this.threads.terminate(names);
    }
    if (this.connected) {
      this.connected = false;
      this.emit("disconnected");
    }
  }
}
exports.IPCManager = IPCManager;
exports.TCPClient = TCPClient;
//# sourceMappingURL=ipc_manager.js.map
