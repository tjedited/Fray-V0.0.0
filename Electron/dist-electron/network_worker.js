"use strict";
const node_worker_threads = require("node:worker_threads");
const ipc_manager = require("./ipc_manager.js");
const parent = node_worker_threads.parentPort;
const routerPort = node_worker_threads.workerData.routerPort;
let client;
let connected = false;
let stopping = false;
let stopped = false;
let retryTimer;
function finish() {
  if (stopped) return;
  stopped = true;
  routerPort.close();
  parent.close();
}
function connect() {
  client = new ipc_manager.TCPClient(node_worker_threads.workerData.host, node_worker_threads.workerData.port, 1e4, 500, {
    onConnect: () => {
      connected = true;
      routerPort.postMessage({ type: "connected" });
    },
    onFrame: (frame) => routerPort.postMessage({ type: "frame", frame: frame.buffer }, [frame.buffer]),
    onError: (error) => parent.postMessage({ type: "error", message: error }),
    onClose: () => {
      if (connected) {
        connected = false;
        routerPort.postMessage({ type: "end" });
      }
      if (stopping) finish();
      else retryTimer = setTimeout(connect, 500);
    }
  });
}
connect();
routerPort.on("message", (event) => {
  if (event.type === "invalid") client.client.destroy();
});
parent.on("message", (event) => {
  if (event.type === "send" || event.type === "shutdown") {
    if (event.frame) {
      if (client.connected) client.send(Buffer.from(event.frame));
      else parent.postMessage({ type: "error", message: "Cannot send: TCP client is not connected." });
    }
    if (event.type === "shutdown") {
      stopping = true;
      clearTimeout(retryTimer);
      client.close();
      if (!connected) finish();
    }
  }
});
//# sourceMappingURL=network_worker.js.map
