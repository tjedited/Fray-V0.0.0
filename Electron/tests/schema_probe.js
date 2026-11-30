import { Header, ProcessKind, PayloadType, MessageType, Command, MessageCategory, MessageNotice } from '../renderer/message_schema';
import { buildFrame, isCommand, isNotice, parseFrame } from '../renderer/message';

try {
  const hex = new URLSearchParams(location.search).get('header');
  const bytes = Uint8Array.from(hex.match(/../g), (pair) => Number.parseInt(pair, 16));
  const decoded = Header.toObject(Header.decode(bytes), { defaults: true, longs: String });
  const header = Header.fromObject({
    protocolVersion: 0,
    messageId: '18446744073709551615',
    timestamp: '18446744073709551614',
    senderName: 'Renderer',
    destinationName: 'Engine',
    targetProject: 'Project',
    payloadType: PayloadType.PAYLOAD_TYPE_JSON,
  });
  const problem = Header.verify(header);
  if (problem) throw new Error(problem);
  const encoded = Array.from(Header.encode(header).finish(), (byte) => byte.toString(16).padStart(2, '0')).join('');
  let malformedRejected = false;
  try {
    Header.decode(Uint8Array.of(0x80));
  } catch {
    malformedRejected = true;
  }
  const notice = parseFrame(buildFrame({
    destinationKind: ProcessKind.PROCESS_KIND_ENGINE, senderKind: ProcessKind.PROCESS_KIND_ELECTRON_RENDERER,
    operationId: MessageNotice.MSG_READY, category: MessageCategory.MESSAGE_CATEGORY_MESSAGE,
  }, { messageId: 2 })).prefix;
  const result = {
    decoded, encoded, malformedRejected,
    processKind: ProcessKind.PROCESS_KIND_ELECTRON_RENDERER,
    payloadType: PayloadType.PAYLOAD_TYPE_JSON,
    messageType: MessageType.MESSAGE_TYPE_NONE,
    command: Command.COMMAND_TEST,
    buildProbe: Command.COMMAND_BUILD_PROBE ?? null,
    nodeAvailable: typeof process !== 'undefined',
    prefixUid: parseFrame(buildFrame({
      destinationKind: ProcessKind.PROCESS_KIND_ENGINE, senderKind: ProcessKind.PROCESS_KIND_ELECTRON_RENDERER,
      operationId: Command.COMMAND_TEST, uid: '00112233445566778899aabbccddeeff',
    }, { messageId: 1 })).prefix.uid,
    notice: isNotice(notice, MessageNotice.MSG_READY) && !isCommand(notice, MessageNotice.MSG_READY),
  };
  const worker = new Worker(new URL('./schema_probe_worker.js', import.meta.url), { type: 'module' });
  worker.onmessage = (event) => {
    result.worker = event.data;
    document.getElementById('result').textContent = JSON.stringify(result);
    worker.terminate();
  };
  worker.onerror = (error) => {
    document.getElementById('result').textContent = JSON.stringify({ error: error.message });
    worker.terminate();
  };
} catch (error) {
  document.getElementById('result').textContent = JSON.stringify({ error: error.message });
}
