import { readFileSync, readdirSync } from 'node:fs';
import { test } from 'node:test';
import assert from 'node:assert/strict';

test('generated portal describes Engine headers and Electron modules', () => {
  const source = readFileSync(new URL('../tools/docs/frontend/src/generated.ts', import.meta.url), 'utf8');
  const match = source.match(/JSON\.parse\(("(?:\\.|[^"\\])*")\);/);
  assert.ok(match, 'Generated portal data must be present');
  const docs = JSON.parse(JSON.parse(match[1]));
  const byId = new Map(docs.map((doc) => [doc.id, doc]));

  const engine = byId.get('engine');
  const narrative = engine.sections.map((section) => section.body).join('\n');
  assert.ok(engine.sections.every((section) => section.format === 'markdown'));
  for (const klass of docs.filter((doc) => doc.kind === 'C++ · class')) {
    assert.ok(narrative.includes(`](#${klass.id})`), `Engine narrative must link ${klass.title}`);
  }
  for (const file of docs.filter((doc) => doc.kind === 'C++ · file' && doc.source?.startsWith('Engine/'))) {
    assert.ok(narrative.includes(`](#${file.id})`), `Engine narrative must link ${file.title}`);
  }
  assert.ok(narrative.includes(`](#${docs.find((doc) => doc.title === 'main' && doc.source?.startsWith('Engine/main.cpp:')).id})`));
  for (const process of ['main', 'renderer']) {
    const processNarrative = byId.get(process).sections.map((section) => section.body).join('\n');
    const modules = docs.filter((doc) => doc.parent === process && doc.kind === 'TypeScript · Module');
    const classes = docs.filter((doc) => doc.title.startsWith(`${process}/`) && doc.kind === 'TypeScript · Class');
    assert.ok(modules.length && classes.length);
    for (const doc of [...modules, ...classes]) {
      assert.ok(processNarrative.includes(`](#${doc.id})`), `${process} narrative must link ${doc.title}`);
    }
  }

  const command = docs.find((doc) => doc.language === 'protobuf' && doc.title === 'Command');
  assert.ok(command?.parameters.length, 'Command values must be present');
  for (const value of command.parameters) {
    assert.ok(value.detail, `Missing description for ${value.name}`);
    assert.ok(value.typeParts?.some((part) => part.text === 'enum' && part.definition));
  }
  const session = docs.find((doc) => doc.language === 'protobuf' && doc.title === 'ProjectSession');
  const entries = session.parameters.find((param) => param.name === 'projects');
  assert.ok(entries.typeParts.some((part) =>
    part.text === 'ProjectSessionEntry' && byId.get(part.target)?.title === 'ProjectSessionEntry'));
  const active = session.parameters.find((param) => param.name === 'active_id');
  assert.ok(active.typeParts.some((part) => part.text === 'string' && part.definition));

  for (const [group, title] of [
    ['main', 'main/thread_manager'],
    ['renderer', 'renderer/main'],
    ['shared', 'shared/frame_builder'],
  ]) {
    const parent = byId.get(group);
    const child = docs.find((doc) => doc.title === title);
    assert.ok(child, `Missing ${title} reference`);
    assert.equal(child.parent, group);
    assert.ok(parent.links.includes(child.id), `${title} must appear in ${group}`);
  }
  assert.ok(docs.some((doc) => doc.title === 'main/thread_manager / ThreadManager'),
    'Main API symbols must be included, not just module names');

  for (const group of ['main', 'renderer', 'shared']) {
    const files = readdirSync(new URL(`../Electron/${group}/`, import.meta.url))
      .filter((name) => /\.(ts|tsx)$/.test(name) && !name.endsWith('.d.ts'));
    for (const file of files) {
      const title = `${group}/${file.replace(/\.(ts|tsx)$/, '')}`;
      const module = docs.find((doc) => doc.title === title && doc.parent === group);
      assert.ok(module, `Missing ${title} reference`);
      assert.ok(module.description && module.description !== 'No description supplied in the source.',
        `Missing ${title} module description`);
    }
  }

  for (const entry of docs.filter((doc) => doc.title.startsWith('shared/'))) {
    assert.ok(entry.description && entry.description !== 'No description supplied in the source.',
      `Missing ${entry.title} description`);
  }

  for (const directory of ['Engine', 'Engine/fray']) {
    const files = readdirSync(new URL(`../${directory}/`, import.meta.url))
      .filter((name) => name.endsWith('.hpp'));
    for (const file of files) {
      const path = `${directory}/${file}`;
      const header = docs.find((doc) => doc.kind === 'C++ · file' && doc.source === path);
      assert.ok(header, `Missing ${path} reference`);
      assert.ok(header.description && header.description !== 'No description supplied in the source.',
        `Missing ${path} file description`);
      for (const fn of docs.filter((doc) => doc.kind === 'C++ · function' && doc.source?.startsWith(`${path}:`))) {
        assert.ok(header.links?.includes(fn.id), `${path} must link to ${fn.title}`);
      }
    }
  }

  const messageHeader = docs.find((doc) => doc.kind === 'C++ · file' && doc.source === 'Engine/fray/ipc/message.hpp');
  const isCommand = docs.find((doc) => doc.kind === 'C++ · function' && doc.title === 'fray::message::isCommand');
  assert.ok(isCommand, 'Missing message header function');
  assert.ok(messageHeader.links?.includes(isCommand.id), 'Header must link to its namespace functions');
  const build = docs.find((doc) => doc.kind === 'C++ · function' && doc.title === 'fray::message::FrameBuilder::build');
  assert.ok(build && messageHeader.links.includes(build.id), 'Header must link to its class methods');
  const buildFrame = docs.find((doc) => doc.title === 'fray::message::buildFrame');
  assert.ok(buildFrame.parameters.some((param) => param.name === 'payload' && param.detail),
    'Parameter documentation must remain in the Parameters table');
  assert.ok(!buildFrame.sections.some((section) => section.title === 'Details'),
    'Parameter and return documentation must not be repeated in Details');
  assert.ok(buildFrame.sections.some((section) => section.title === 'Return value' && section.body.includes('MESSAGE_TOO_LARGE')),
    'Return documentation must remain available');
  const encodePrefix = docs.find((doc) => doc.title === 'fray::message::encodePrefix');
  assert.ok(!encodePrefix.sections.some((section) => section.title === 'Details'),
    'A function with only parameter documentation should not have a Details section');
  const silentFlags = docs.find((doc) => doc.title === 'fray::message::SILENT_FLAGS');
  assert.match(silentFlags.description, /neither logged nor shown in the Console/);
  assert.ok(!silentFlags.sections.some((section) => section.title === 'Details'),
    'A sole description should not be repeated in Details');
  const functionLinks = messageHeader.links.map((id) => byId.get(id)).filter((doc) => doc.kind === 'C++ · function');
  assert.ok(functionLinks.every((doc) => doc.source.startsWith('Engine/fray/ipc/message.hpp:')),
    'Header must not link to functions from other files');
  assert.equal(new Set(messageHeader.links).size, messageHeader.links.length, 'Header links must not repeat');

  const threadHeader = docs.find((doc) =>
    doc.kind === 'C++ · file' && doc.source === 'Engine/fray/threads/thread_manager.hpp');
  const threadType = (title) => {
    const doc = docs.find((entry) => entry.title === title);
    assert.ok(doc, `Missing ${title}`);
    return doc;
  };
  const stopToken = threadType('fray::threads::StopToken');
  const state = threadType('fray::threads::StopToken::State');
  const queue = threadType('fray::threads::TaskQueue');
  const threadManager = threadType('fray::threads::ThreadManager');
  const record = threadType('fray::threads::ThreadManager::Entry');
  const alias = threadType('fray::threads::ThreadManager::Id');
  for (const doc of [stopToken, state, queue, threadManager, record, alias]) {
    assert.ok(threadHeader.links.includes(doc.id), `Thread header must list ${doc.title}`);
  }
  assert.equal(state.parent, stopToken.id);
  assert.ok(stopToken.links.includes(state.id));
  assert.match(stopToken.sections.find((section) => section.title === 'Details').body, /implicit destructor releases/i);
  assert.match(queue.sections.find((section) => section.title === 'Details').body, /does not shut down or join a runner/i);
  assert.deepEqual(new Set(state.members.map((member) => member.title.split('::').at(-1))),
    new Set(['mutex', 'wake', 'stop']));
  assert.equal(record.parent, threadManager.id);
  assert.ok(threadManager.links.includes(record.id) && threadManager.links.includes(alias.id));
  for (const method of ['post', 'shutdown', 'run']) {
    assert.ok(queue.links.includes(threadType(`fray::threads::TaskQueue::${method}`).id));
  }
  for (const method of ['stopRequested', 'waitFor', 'requestStop']) {
    assert.ok(stopToken.links.includes(threadType(`fray::threads::StopToken::${method}`).id));
  }
  const constructors = docs.filter((doc) => doc.title === 'fray::threads::ThreadManager::ThreadManager');
  assert.ok(constructors.some((doc) => /empty registry/i.test(doc.description)));
  const destructor = threadType('fray::threads::ThreadManager::~ThreadManager');
  assert.ok(threadManager.links.includes(destructor.id) && threadHeader.links.includes(destructor.id));
  assert.match(destructor.description, /stop and joins/i);
  assert.match(destructor.sections.find((section) => section.title === 'Details').body, /blocks/i);

  const parseFrame = docs.find((doc) => doc.title === 'fray::message::parseFrame');
  for (const [doc, name, target] of [
    [buildFrame, 'F_err', 'F_err'],
    [buildFrame, 'Header', 'Header'],
    [parseFrame, 'InData', 'fray::message::InData'],
  ]) {
    const part = doc.signatureParts.find((item) => item.text === name && item.target);
    assert.ok(part, `${doc.title} must resolve ${name} in its signature`);
    assert.equal(byId.get(part.target)?.title, target);
  }
  const size = buildFrame.parameters.find((param) => param.name === 'payloadSize').typeParts[0];
  assert.equal(size.text, 'F_size');
  assert.equal(byId.get(size.target)?.title, 'F_size');
  assert.ok(parseFrame.parameters.find((param) => param.name === 'out').typeParts.some((part) =>
    part.text === 'InData' && byId.get(part.target)?.title === 'fray::message::InData'));
  for (const doc of docs) {
    const inHeader = /^Engine\/.*\.hpp:\d+$/.test(doc.source || '');
    const inMain = doc.title.startsWith('main/') && doc.title.includes(' / ');
    if (doc.signatureParts) {
      assert.ok(inHeader || inMain, `${doc.title} must be in a reviewed source`);
      assert.equal(doc.signatureParts.map((part) => part.text).join(''), doc.signature);
    }
    for (const param of doc.parameters || []) {
      if (!param.typeParts) continue;
      assert.ok(inHeader || inMain || doc.language === 'protobuf', `${doc.title} must be in a reviewed source`);
      assert.equal(param.typeParts.map((part) => part.text).join(''), param.type);
    }
    const uidHex = docs.find((doc) => doc.title === 'fray::identity::hex');
    assert.ok(uidHex.parameters.some((param) => param.typeParts?.some((part) =>
      part.text === 'Uid' && byId.get(part.target)?.title === 'fray::identity::Uid')),
    'UID parameter types must link to the UID definition outside message.hpp');
    for (const [source, suggestion] of [
      ['Engine/fray/core/uid.hpp', 'fray::message::assignUid'],
      ['Engine/fray/ipc/message_router.hpp', 'fray::message::Prefix'],
      ['Engine/fray/process/process_manager.hpp', 'fray::process::spawn'],
      ['Engine/fray/fray/console/console_list.hpp', 'fray::console::EntryList'],
      ['Engine/fray/fray/application/application_style.hpp', 'fray::style::loadStyleFile'],
      ['Engine/fray/fray/application/application_style.hpp', 'fray::style::saveStyleFile'],
      ['Engine/fray/utilities/system_fonts.hpp', 'fray::fonts::installedFamilies'],
    ]) {
      const header = docs.find((doc) => doc.kind === 'C++ · file' && doc.source === source);
      const linked = header.descriptionParts?.find((part) => part.text === suggestion && part.target);
      assert.ok(linked, `${source} must link its related-code suggestion`);
      assert.equal(byId.get(linked.target)?.title, suggestion);
    }
  }

  const messagingDocs = docs.filter((doc) =>
    (doc.source === 'Engine/fray/ipc/message.hpp' || doc.source?.startsWith('Engine/fray/ipc/message.hpp:')) &&
    /(?:^|[. ;])see fray::/i.test(doc.description));
  assert.ok(messagingDocs.length > 20, 'Expected messaging descriptions with related-code suggestions');
  for (const doc of messagingDocs) {
    const suggestion = doc.description.slice(doc.description.search(/\bsee fray::/i));
    const names = suggestion.match(/fray::[A-Za-z0-9_:]+/g) || [];
    for (const name of names) {
      const link = doc.descriptionParts?.find((part) => part.text === name && part.target);
      assert.ok(link, `${doc.title} must link its suggestion ${name}`);
      assert.equal(byId.get(link.target)?.title, name, `${name} must point to its own reference page`);
    }
    assert.equal(doc.descriptionParts.map((part) => part.text).join(''), doc.description,
      `${doc.title} must retain its complete description`);
  }

  const memberKinds = new Map([
    ['C++ · struct', 'C++ · variable'],
    ['C++ · class', 'C++ · variable'],
    ['TypeScript · Interface', 'TypeScript · Property'],
    ['TypeScript · Class', 'TypeScript · Property'],
  ]);
  const memberParents = new Set();
  for (const doc of docs) {
    for (const member of doc.members || []) {
      memberParents.add(doc.kind);
      assert.equal(member.kind, memberKinds.get(doc.kind));
      assert.ok(member.id && member.title && member.description);
      assert.ok(!byId.has(member.id), `${member.title} must not retain its own page`);
      assert.ok(!doc.links?.includes(member.id), `${member.title} must not be duplicated in the reference list`);
      if (member.signatureParts) assert.equal(member.signatureParts.map((part) => part.text).join(''), member.signature);
      if (member.descriptionParts) assert.equal(member.descriptionParts.map((part) => part.text).join(''), member.description);
    }
    if (memberKinds.has(byId.get(doc.parent)?.kind) &&
        (byId.get(doc.parent).kind !== 'TypeScript · Class' || doc.title.startsWith('main/'))) {
      assert.notEqual(doc.kind, memberKinds.get(byId.get(doc.parent).kind), `${doc.title} must be consolidated`);
    }
  }
  assert.deepEqual(memberParents, new Set(memberKinds.keys()),
    'Expected consolidated struct fields, class variables, and interface properties');
  const prefix = docs.find((doc) => doc.title === 'fray::message::Prefix');
  assert.ok(prefix.members.some((member) => member.title === 'fray::message::Prefix::length' && member.signatureParts),
    'Message fields must retain type hover metadata');
  const tsInterface = docs.find((doc) => doc.kind === 'TypeScript · Interface' && doc.members?.length);
  assert.ok(tsInterface.members.some((member) => member.source && member.legacy),
    'Interface properties must retain their source links');
  const ipc = docs.find((doc) => doc.title === 'main/ipc_manager / IPCManager');
  assert.ok(ipc.members.some((member) => member.title.endsWith(' / threads')),
    'Private Main class state must be included');
  assert.ok(docs.some((doc) => doc.title === 'main/ipc_manager / TCPClient / tryConnect'),
    'Private Main methods must be included');
  for (const title of ['main/preload / frayBridge', 'main/preload / windowId', 'main/main / finishShutdown']) {
    const entry = docs.find((doc) => doc.title === title);
    assert.ok(entry && entry.description !== 'No description supplied in the source.', `Missing ${title}`);
    assert.match(entry.source, /^main\/.+\.ts:\d+$/);
  }

  const constructor = docs.find((doc) => doc.title === 'main/ipc_manager / IPCManager / constructor');
  assert.ok(!constructor.sections.some((section) => section.title === 'Signature notes'),
    'A single signature summary must not be repeated in Details');
  assert.ok(constructor.sections.some((section) => section.title === 'Return value'));
  assert.ok(!constructor.sections.some((section) => /^(Signature notes|Return value) \d/.test(section.title)));
  const nativeIconButton = docs.find((doc) => doc.title === 'renderer/native_icon_button / NativeIconButton');
  assert.ok(nativeIconButton?.description, 'Native Icon Button reference must be present');
});

test('description symbol and file references link unique targets', () => {
  const source = readFileSync(new URL('../tools/docs/frontend/src/generated.ts', import.meta.url), 'utf8');
  const match = source.match(/JSON\.parse\(("(?:\\.|[^"\\])*")\);/);
  assert.ok(match);
  const docs = JSON.parse(JSON.parse(match[1]));
  const byTitle = new Map();
  for (const doc of docs) {
    const matches = byTitle.get(doc.title) || [];
    matches.push(doc);
    byTitle.set(doc.title, matches);
  }
  const references = /\bfray::[A-Za-z_]\w*(?:::[A-Za-z_]\w*)*\b|\b(?:[A-Za-z0-9_.-]+\/)*[A-Za-z0-9_.-]+\.(?:hpp|cpp|ts|tsx|js)\b/g;
  for (const doc of docs) {
    for (const entry of [doc, ...(doc.members || [])]) {
      const linked = new Set((entry.descriptionParts || [])
        .filter((part) => part.target)
        .map((part) => part.text));
      for (const candidate of entry.description.matchAll(references)) {
        const title = candidate[0].includes('/') ? candidate[0].split('/').at(-1) : candidate[0];
        if (byTitle.get(title)?.length === 1)
          assert.ok(linked.has(candidate[0]), `${entry.title} must link ${candidate[0]}`);
      }
    }
  }
  const recovery = docs.find((doc) => doc.title === 'fray::style::ensureRecoveryTable');
  assert.ok(recovery.descriptionParts.some((part) =>
    part.text === 'fray::style::readRecovery' &&
    docs.some((doc) => doc.id === part.target && doc.title === part.text)),
  'Style recovery descriptions must link related helpers');
});

test('Main thread manager and Engine entry point have linked lifecycle documentation', () => {
  const source = readFileSync(new URL('../tools/docs/frontend/src/generated.ts', import.meta.url), 'utf8');
  const match = source.match(/JSON\.parse\(("(?:\\.|[^"\\])*")\);/);
  assert.ok(match);
  const docs = JSON.parse(JSON.parse(match[1]));
  const byId = new Map(docs.map((doc) => [doc.id, doc]));
  const find = (title) => {
    const doc = docs.find((entry) => entry.title === title);
    assert.ok(doc, `Missing reference ${title}`);
    return doc;
  };
  const related = (doc, text, target) => {
    const link = doc.descriptionParts?.find((part) => part.text === text && part.target);
    assert.ok(link, `${doc.title} must link ${text}`);
    assert.equal(byId.get(link.target)?.title, target);
    assert.equal(doc.descriptionParts.map((part) => part.text).join(''), doc.description);
  };
  const prefix = 'main/thread_manager / ThreadManager';
  const module = find('main/thread_manager');
  const manager = find(prefix);
  const spawn = find(`${prefix} / spawn`);
  const wait = find(`${prefix} / wait`);
  const terminate = find(`${prefix} / terminate`);
  const entry = find('main/thread_manager / ThreadEntry');
  assert.ok(module.links.includes(entry.id), 'The non-exported interface must be listed in its module');
  assert.deepEqual(new Set(entry.members.map(member => member.title.split(' / ').at(-1))), new Set(['worker', 'exit']));
  assert.ok(entry.members.every(member => member.description && member.signatureParts));
  assert.match(entry.source, /^main\/thread_manager\.ts:\d+$/);
  assert.ok(entry.members.every(member => /^main\/thread_manager\.ts:\d+$/.test(member.source)));
  assert.match(spawn.signatureParts.find(part => part.text === 'Worker').declaration, /^class Worker/);
  assert.match(spawn.parameters.find(param => param.name === 'transferList').typeParts
    .find(part => part.text === 'Transferable').declaration, /^type Transferable\s*=/);
  assert.ok(spawn.parameters.find(param => param.name === 'name').typeParts[0].definition);
  related(module, 'ThreadManager', prefix);
  related(manager, 'ThreadManager.spawn', `${prefix} / spawn`);
  related(spawn, 'ThreadManager.wait', `${prefix} / wait`);
  related(wait, 'ThreadManager.terminate', `${prefix} / terminate`);
  related(terminate, 'ThreadManager.wait', `${prefix} / wait`);
  const constructor = find(`${prefix} / constructor`);
  assert.match(constructor.description, /implicit default constructor/);
  assert.match(constructor.description, /empty registry; it does not start any workers/);
  assert.match(constructor.description, /no destructor or automatic worker cleanup/);
  assert.equal(constructor.descriptionParts.map((part) => part.text).join(''), constructor.description);
  related(constructor, 'ThreadManager.spawn', `${prefix} / spawn`);
  assert.match(spawn.description, /does not confirm that any\s+message was received or executed/);
  assert.match(spawn.sections.find((section) => section.title === 'Throws').body, /name is already registered/);
  assert.match(wait.description, /workers registered later are not included/);
  assert.match(wait.description, /no timeout/);
  assert.match(terminate.description, /termination failure rejects/);
  for (const doc of [spawn, wait, terminate]) {
    assert.ok(doc.parameters?.every((parameter) => parameter.detail), `${doc.title} needs parameter descriptions`);
    assert.ok(!doc.sections.some((section) => section.title === 'Signature notes'), `${doc.title} must not repeat its summary`);
  }
  const file = find('main.cpp');
  const main = find('main');
  for (const doc of [file, main]) {
    const link = doc.descriptionParts?.find((part) => part.target);
    assert.ok(link && byId.has(link.target), `${doc.title} must link related code`);
  }
  assert.ok(file.links.includes(main.id));
  assert.match(main.description, /does not confirm that Electron started successfully or connected/);
  assert.match(main.description, /--no-ui.*must stop IPC/);
  assert.match(main.sections.find((section) => section.title === 'Return value').body, /application-state.*error/);
});

test('routing and readiness documentation links related code without duplicating parameters', () => {
  const source = readFileSync(new URL('../tools/docs/frontend/src/generated.ts', import.meta.url), 'utf8');
  const match = source.match(/JSON\.parse\(("(?:\\.|[^"\\])*")\);/);
  assert.ok(match);
  const docs = JSON.parse(JSON.parse(match[1]));
  const byId = new Map(docs.map((doc) => [doc.id, doc]));
  const pages = docs.filter((doc) =>
    /^Engine\/fray\/ipc\/(neighbor_monitor|outgoing_router)\.hpp(?::\d+)?$/.test(doc.source || '') &&
    ['C++ · file', 'C++ · class', 'C++ · struct', 'C++ · function'].includes(doc.kind));
  assert.ok(pages.some((doc) => doc.title === 'fray::routing::NeighborMonitor::tick'));
  assert.ok(pages.some((doc) => doc.title === 'fray::routing::OutgoingRouter::send'));
  for (const doc of pages) {
    const suggestion = doc.description.match(/\bSee (fray::[A-Za-z0-9_:]+)/)?.[1];
    assert.ok(suggestion, `${doc.title} must suggest related code`);
    const link = doc.descriptionParts?.find((part) => part.text === suggestion && part.target);
    assert.ok(link, `${doc.title} must link ${suggestion}`);
    assert.equal(byId.get(link.target)?.title, suggestion);
  }
  const send = docs.find((doc) => doc.title === 'fray::routing::OutgoingRouter::send');
  assert.ok(!send.sections.some((section) => section.title === 'Details'),
    'Parameters must not be repeated in Details');
  assert.match(send.sections.find((section) => section.title === 'Return value').body, /local dispatch callback/);
  const queue = docs.find((doc) => doc.title === 'fray::routing::NeighborMonitor::QueueHealth');
  for (const name of ['destination', 'depth', 'oldestAgeMs']) {
    const member = queue.members.find((item) => item.title.endsWith(`::${name}`));
    assert.ok(member && member.description !== 'No description supplied in the source.', `${name} needs a description`);
  }
});

test('IPC documentation links related code and distinguishes local work from delivery', () => {
  const source = readFileSync(new URL('../tools/docs/frontend/src/generated.ts', import.meta.url), 'utf8');
  const match = source.match(/JSON\.parse\(("(?:\\.|[^"\\])*")\);/);
  assert.ok(match);
  const docs = JSON.parse(JSON.parse(match[1]));
  const byId = new Map(docs.map((doc) => [doc.id, doc]));
  const pages = docs.filter((doc) =>
    (doc.title.startsWith('fray::ipc') || /^Engine\/fray\/ipc\/(ipc_manager|peer_router|shutdown_coordinator|tcp_server)\.hpp$/.test(doc.source || '')) &&
    ['C++ · namespace', 'C++ · file', 'C++ · class', 'C++ · typedef', 'C++ · function'].includes(doc.kind));
  for (const title of ['fray::ipc', 'ipc_manager.hpp', 'fray::ipc::IPCManager', 'fray::ipc::TCPServer',
    'fray::ipc::PeerRouter', 'fray::ipc::ShutdownCoordinator']) {
    assert.ok(pages.some((doc) => doc.title === title), `Missing IPC reference ${title}`);
  }
  for (const doc of pages) {
    const suggestion = doc.description.match(/\bSee (fray::[A-Za-z0-9_:]+)/)?.[1];
    assert.ok(suggestion, `${doc.title} must suggest related code`);
    const link = doc.descriptionParts?.find((part) => part.text === suggestion && part.target);
    assert.ok(link, `${doc.title} must link ${suggestion}`);
    assert.equal(byId.get(link.target)?.title, suggestion);
    for (const member of doc.members || []) {
      assert.notEqual(member.description, 'No description supplied in the source.', `${member.title} needs a description`);
    }
  }
  const get = (name) => {
    const doc = docs.find((entry) => entry.title === `fray::ipc::${name}`);
    assert.ok(doc, `Missing IPC reference ${name}`);
    return doc;
  };
  const send = get('IPCManager::send');
  assert.match(send.description, /ttl_ms.*0 = until the destination is ready/);
  assert.match(send.description, /not confirmation of receipt or execution/);
  assert.match(send.sections.find((section) => section.title === 'Return value').body, /queued for the router/);
  assert.match(get('IPCManager::route').description, /Readiness messages and broadcasts always go out at once/);
  assert.match(get('IPCManager::routeMulticast').description, /Invalid recipients and control traffic are rejected/);
  assert.match(get('IPCManager::identify').sections.find((section) => section.title === 'Return value').body,
    /original frame if identity assignment fails/);
  assert.match(get('IPCManager::wait').description, /local wait, not an acknowledgment from another process/);
  assert.match(get('IPCManager::wait').description, /joins local workers/);
  assert.match(get('TCPServer::drainAndStop').description, /at most one second/);
  assert.match(get('TCPServer::drainAndStop').description, /does not acknowledge peer receipt/);
  const startup = docs.find((doc) => doc.title === 'fray::StartupManager::finishIfReady');
  assert.ok(startup, 'Startup transition belongs to the application coordinator');
  assert.match(startup.description, /every requirement and the intro/);
  assert.ok(!get('TCPServer::accept').sections.some((section) => section.title === 'Details'),
    'An implementation placeholder must not appear as Details');
});

test('thread and log manager documentation links related code and retains lifetime caveats', () => {
  const source = readFileSync(new URL('../tools/docs/frontend/src/generated.ts', import.meta.url), 'utf8');
  const match = source.match(/JSON\.parse\(("(?:\\.|[^"\\])*")\);/);
  assert.ok(match);
  const docs = JSON.parse(JSON.parse(match[1]));
  const byId = new Map(docs.map((doc) => [doc.id, doc]));
  const pages = docs.filter((doc) =>
    /^Engine\/fray\/(?:threads\/thread_manager\.hpp|logs\/log_manager\.hpp)(?::\d+)?$/
      .test(doc.source || '') &&
    ['C++ · file', 'C++ · class', 'C++ · struct', 'C++ · function'].includes(doc.kind));
  for (const title of [
    'fray::threads::ThreadManager::join',
    'fray::logs::LogManager::attach',
    'fray::logs::LogManager::stop',
  ]) {
    assert.ok(pages.some((doc) => doc.title === title), `Missing ${title}`);
  }
  for (const doc of pages) {
    const suggestion = doc.description.match(/\bSee (fray::[A-Za-z0-9_:]+)/)?.[1];
    assert.ok(suggestion, `${doc.title} must suggest related code`);
    const link = doc.descriptionParts?.find((part) => part.text === suggestion && part.target);
    assert.ok(link, `${doc.title} must link ${suggestion}`);
    assert.equal(byId.get(link.target)?.title, suggestion);
  }
  const join = docs.find((doc) => doc.title === 'fray::threads::ThreadManager::join');
  assert.match(join.sections.find((section) => section.title === 'Details').body, /block.*thread ends/i);
  const stop = docs.find((doc) => doc.title === 'fray::logs::LogManager::stop');
  assert.match(stop.sections.find((section) => section.title === 'Details').body, /Stop and join/);
});

test('storage and logging documentation links related code and keeps important caveats', () => {
  const source = readFileSync(new URL('../tools/docs/frontend/src/generated.ts', import.meta.url), 'utf8');
  const match = source.match(/JSON\.parse\(("(?:\\.|[^"\\])*")\);/);
  assert.ok(match);
  const docs = JSON.parse(JSON.parse(match[1]));
  const byId = new Map(docs.map((doc) => [doc.id, doc]));
  const pages = docs.filter((doc) =>
    /^(?:Engine\/fray\/(?:fray\/application\/application_state_location|storage\/history_manager)\.hpp|Engine\/fray\/logs\/(?:log_functions|log_manager|log_store)\.hpp)(?::\d+)?$/
      .test(doc.source || '') &&
    ['C++ · file', 'C++ · class', 'C++ · struct', 'C++ · function'].includes(doc.kind));
  for (const title of [
    'application_state_location.hpp', 'fray::history::HistoryManager::record',
    'fray::logs::engineWarn', 'fray::logs::LogStore::page',
  ]) {
    assert.ok(pages.some((doc) => doc.title === title), `Missing ${title}`);
  }
  for (const doc of pages) {
    const suggestion = doc.description.match(/\bSee (fray::[A-Za-z0-9_:]+)/)?.[1];
    assert.ok(suggestion, `${doc.title} must suggest related code`);
    const link = doc.descriptionParts?.find((part) => part.text === suggestion && part.target);
    assert.ok(link, `${doc.title} must link ${suggestion}`);
    assert.equal(byId.get(link.target)?.title, suggestion);
  }
  const warning = docs.find((doc) => doc.title === 'fray::logs::engineWarn');
  assert.ok(!warning.sections.some((section) => section.title === 'Details'),
    'Variadic arguments must not be repeated in Details');
  assert.match(warning.parameters.find((parameter) => parameter.name === 'fmt').detail, /remaining arguments/);
  const page = docs.find((doc) => doc.title === 'fray::logs::LogStore::page');
  assert.match(page.sections.find((section) => section.title === 'Details').body, /errors are skipped/);
});

test('filesystem documentation links related code and retains ownership and delivery caveats', () => {
  const source = readFileSync(new URL('../tools/docs/frontend/src/generated.ts', import.meta.url), 'utf8');
  const match = source.match(/JSON\.parse\(("(?:\\.|[^"\\])*")\);/);
  assert.ok(match);
  const docs = JSON.parse(JSON.parse(match[1]));
  const byId = new Map(docs.map((doc) => [doc.id, doc]));
  const pages = docs.filter((doc) =>
    /^Engine\/fray\/utilities\/(file_watcher|file_manager)\.hpp(?::\d+)?$/.test(doc.source || '') &&
    ['C++ · file', 'C++ · namespace', 'C++ · class', 'C++ · struct', 'C++ · function'].includes(doc.kind));
  for (const title of [
    'fray::watch', 'fray::files', 'fray::watch::FileWatcher::dispatch',
    'fray::files::FileManager::open', 'fray::files::FileManager::save',
  ]) {
    assert.ok(pages.some((doc) => doc.title === title), `Missing ${title}`);
  }
  for (const doc of pages) {
    const suggestion = doc.description.match(/\bSee (fray::[A-Za-z0-9_:]+)/)?.[1];
    assert.ok(suggestion, `${doc.title} must suggest related code`);
    const link = doc.descriptionParts?.find((part) => part.text === suggestion && part.target);
    assert.ok(link, `${doc.title} must link ${suggestion}`);
    assert.equal(byId.get(link.target)?.title, suggestion);
  }
  const watcher = docs.find((doc) => doc.title === 'fray::watch::FileWatcher::dispatch');
  assert.match(watcher.description, /handlers unlocked/);
  const save = docs.find((doc) => doc.title === 'fray::files::FileManager::save');
  assert.match(save.description, /no attached state managers/);
  const open = docs.find((doc) => doc.title === 'fray::files::FileManager::open');
  assert.match(open.sections.find((section) => section.title === 'Return value').body, /PROJECT_CONFLICT/);
});

test('message handler headers expose their defined methods and related reference links', () => {
  const source = readFileSync(new URL('../tools/docs/frontend/src/generated.ts', import.meta.url), 'utf8');
  const match = source.match(/JSON\.parse\(("(?:\\.|[^"\\])*")\);/);
  assert.ok(match);
  const docs = JSON.parse(JSON.parse(match[1]));
  const byId = new Map(docs.map((doc) => [doc.id, doc]));
  const byTitle = new Map(docs.map((doc) => [doc.title, doc]));
  const methods = {
    'fray/projects/project_message_handler.hpp': [
      'fray::projects::ProjectManager::handleProjectMessage',
    ],
    'fray/projects/project_dispatch.hpp': [
      'fray::FrayManager::handleProjectMessage',
      'fray::FrayManager::dispatchProjectMessage',
    ],
    'fray/projects/project_lifecycle.hpp': [
      'fray::FrayManager::watchRenames',
      'fray::FrayManager::announceActiveProject',
      'fray::FrayManager::watchProjectOpenings',
      'fray::FrayManager::restoreProjects',
    ],
    'fray/console/prompt_manager.hpp': [
      'fray::PromptManager::request', 'fray::PromptManager::respond',
      'fray::PromptManager::takeResponse', 'fray::PromptManager::cancel',
    ],
    'fray/console/prompt_handler.hpp': [
      'fray::FrayManager::requestPrompt',
      'fray::FrayManager::handlePromptResponse',
    ],
    'fray/startup/fray_startup.hpp': [
      'fray::FrayManager::startLoading',
    ],
    'fray/fray_message_handler.hpp': [
      'fray::FrayManager::handleApplicationMessage',
    ],
    'fray/console/console_message_handler.hpp': [
      'fray::ConsoleManager::describeCommand', 'fray::ConsoleManager::sendConsoleEntry',
      'fray::ConsoleManager::recordCommand', 'fray::ConsoleManager::handleNotification',
      'fray::ConsoleManager::addNotification', 'fray::ConsoleManager::handleReceipt',
      'fray::ConsoleManager::forwardLogEntry', 'fray::ConsoleManager::handleLogMessage',
    ],
  };
  const pages = new Set();
  for (const [file, names] of Object.entries(methods)) {
    const header = docs.find((doc) => doc.kind === 'C++ · file' && doc.source === `Engine/fray/${file}`);
    assert.ok(header);
    pages.add(header);
    for (const doc of docs.filter((doc) =>
      doc.source?.startsWith(`Engine/fray/${file}:`) &&
      ['C++ · function', 'C++ · struct'].includes(doc.kind))) pages.add(doc);
    for (const name of names) {
      const doc = byTitle.get(name);
      assert.ok(doc, `Missing ${name}`);
      assert.ok(header.links?.includes(doc.id), `${file} must link its definition of ${name}`);
      assert.equal(header.links.filter((id) => id === doc.id).length, 1);
      pages.add(doc);
    }
  }
  for (const doc of pages) {
    const suggestion = doc.description.match(/\bSee (fray::[A-Za-z0-9_:]+)/)?.[1];
    assert.ok(suggestion, `${doc.title} must suggest related code`);
    const link = doc.descriptionParts?.find((part) => part.text === suggestion && part.target);
    assert.ok(link, `${doc.title} must link ${suggestion}`);
    assert.equal(byId.get(link.target)?.title, suggestion);
    assert.ok(!doc.sections.some((section) => /Definition of FrayManager::/.test(section.body)),
      `${doc.title} must not contain a placeholder Details section`);
  }
  const forward = byTitle.get('fray::ConsoleManager::forwardLogEntry');
  assert.match(forward.sections.find((section) => section.title === 'Details').body, /no expiry/);
  const describe = byTitle.get('fray::ConsoleManager::describeCommand');
  assert.match(describe.sections.find((section) => section.title === 'Return value').body, /microseconds/);
  const prompt = byTitle.get('fray::FrayManager::requestPrompt');
  assert.match(prompt.description, /independently/);
});

test('state manager reference explains typed storage, ownership, and conversion limits', () => {
  const source = readFileSync(new URL('../tools/docs/frontend/src/generated.ts', import.meta.url), 'utf8');
  const match = source.match(/JSON\.parse\(("(?:\\.|[^"\\])*")\);/);
  assert.ok(match);
  const docs = JSON.parse(JSON.parse(match[1]));
  const byId = new Map(docs.map((doc) => [doc.id, doc]));
  const pages = docs.filter((doc) =>
    /^Engine\/fray\/storage\/state_manager\.hpp(?::\d+)?$/.test(doc.source || '') &&
    ['C++ · file', 'C++ · class', 'C++ · function', 'C++ · typedef'].includes(doc.kind));
  const namespace = docs.find((doc) => doc.title === 'fray::state' && doc.kind === 'C++ · namespace');
  assert.ok(namespace);
  pages.push(namespace);
  for (const doc of pages) {
    const suggestion = doc.description.match(/\bSee (fray::[A-Za-z0-9_:]+)/)?.[1];
    assert.ok(suggestion, `${doc.title} must suggest related code`);
    const link = doc.descriptionParts?.find((part) => part.text === suggestion && part.target);
    assert.ok(link, `${doc.title} must link ${suggestion}`);
    assert.equal(byId.get(link.target)?.title, suggestion);
  }
  const find = (title) => pages.find((doc) => doc.title === `fray::state::StateManager::${title}`);
  const header = pages.find((doc) => doc.kind === 'C++ · file');
  for (const doc of pages.filter((entry) => entry.kind === 'C++ · function')) {
    assert.ok(header.links?.includes(doc.id), `Header must link ${doc.signature}`);
  }
  assert.match(find('open').description, /transactionally/);
  assert.match(find('projectAvailable').description, /weak lifetime token/i);
  assert.match(find('read').description, /output is changed only on a successful read/);
  assert.match(find('write').description, /recreate a missing table once/);
  assert.match(find('withDatabase').description, /mutex.*held/i);
  const floatRead = pages.find((doc) => doc.title === 'fray::state::StateManager::get' &&
    doc.parameters?.some((parameter) => parameter.name === 'value' && parameter.type === 'F_float &'));
  assert.ok(floatRead);
  assert.match(floatRead.sections.find((section) => section.title === 'Return value').body, /STATE_VALUE_OUT_OF_RANGE/);
  const binaryWrite = pages.find((doc) => doc.title === 'fray::state::StateManager::set' &&
    doc.parameters?.some((parameter) => parameter.name === 'value' && parameter.type === 'const Binary &'));
  assert.ok(binaryWrite);
  assert.match(binaryWrite.description, /empty blob/);
  assert.ok(!binaryWrite.sections.some((section) => section.title === 'Details'),
    'Parameters must not be repeated in Details');
});

test('project manager reference documents asynchronous lifecycle and coordinated resources', () => {
  const source = readFileSync(new URL('../tools/docs/frontend/src/generated.ts', import.meta.url), 'utf8');
  const match = source.match(/JSON\.parse\(("(?:\\.|[^"\\])*")\);/);
  assert.ok(match);
  const docs = JSON.parse(JSON.parse(match[1]));
  const byId = new Map(docs.map((doc) => [doc.id, doc]));
  const pages = docs.filter((doc) =>
    /^Engine\/fray\/fray\/projects\/project_manager\.hpp(?::\d+)?$/.test(doc.source || '') &&
    ['C++ · file', 'C++ · class', 'C++ · struct', 'C++ · function'].includes(doc.kind));
  const header = pages.find((doc) => doc.kind === 'C++ · file');
  assert.ok(header);
  const find = (name) => pages.find((doc) => doc.title === `fray::projects::ProjectManager::${name}`);
  for (const name of ['open', 'resolveDatabase', 'applyName', 'rename', 'close', 'closeNow', 'handleProjectMessage']) {
    assert.ok(find(name), `Missing project manager reference: ${name}`);
  }
  for (const doc of pages) {
    const suggestion = doc.description.match(/\bSee (fray::[A-Za-z0-9_:]+)/)?.[1];
    assert.ok(suggestion, `${doc.title} must suggest related code`);
    const link = doc.descriptionParts?.find((part) => part.text === suggestion && part.target);
    assert.ok(link, `${doc.title} must link ${suggestion}`);
    assert.equal(byId.get(link.target)?.title, suggestion);
    if (doc.kind === 'C++ · function') assert.ok(header.links?.includes(doc.id), `Header must link ${doc.title}`);
  }
  for (const [name, members] of [
    ['CloseStatus', ['closing', 'result']],
    ['RenameStatus', ['renaming', 'result']],
    ['RenameRequest', ['name', 'workspace', 'renameFolder', 'databaseStem']],
  ]) {
    const parent = find(name);
    for (const member of members) {
      const field = parent.members?.find((item) => item.title.endsWith(`::${member}`));
      assert.ok(field && field.description !== 'No description supplied in the source.', `${name}::${member} needs a description`);
    }
  }
  assert.match(find('rename').sections.find((section) => section.title === 'Return value').body, /queued/);
  assert.match(find('close').description, /without waiting/);
  assert.match(find('stopThread').description, /join/i);
  assert.match(find('requestStopThreads').description, /without joining/);
  assert.match(find('applyName').description, /reopen or state-write failures can occur after paths change/);
  assert.match(find('state').description, /reference is invalidated/);
  assert.match(find('looksLikeFrayDatabase').description, /does not inspect rows or validate column types/);
});

test('Fray manager reference explains asynchronous coordination and local ownership', () => {
  const source = readFileSync(new URL('../tools/docs/frontend/src/generated.ts', import.meta.url), 'utf8');
  const match = source.match(/JSON\.parse\(("(?:\\.|[^"\\])*")\);/);
  assert.ok(match);
  const docs = JSON.parse(JSON.parse(match[1]));
  const byId = new Map(docs.map((doc) => [doc.id, doc]));
  const pages = docs.filter((doc) =>
    /^Engine\/fray\/fray\/(fray_manager|application\/application_(state|history|style)_manager|console\/console_manager|projects\/project_registry)\.hpp(?::\d+)?$/.test(doc.source || '') &&
    ['C++ · file', 'C++ · class', 'C++ · struct', 'C++ · typedef', 'C++ · function'].includes(doc.kind));
  assert.ok(pages.length >= 115, 'Expected manager header, types, and methods');
  for (const doc of pages) {
    const header = pages.find((item) => item.kind === 'C++ · file' &&
      item.source === doc.source.split(':')[0]);
    assert.ok(header, `Missing header for ${doc.title}`);
    const suggestion = doc.description.match(/\bSee (fray::[A-Za-z0-9_:]+)/)?.[1];
    assert.ok(suggestion, `${doc.title} must suggest related code`);
    const link = doc.descriptionParts?.find((part) => part.text === suggestion && part.target);
    assert.ok(link, `${doc.title} must link ${suggestion}`);
    assert.equal(byId.get(link.target)?.title, suggestion);
    if (doc.kind === 'C++ · function') assert.ok(header.links?.includes(doc.id), `Header must link ${doc.title}`);
    for (const member of doc.members || []) {
      assert.notEqual(member.description, 'No description supplied in the source.', `${member.title} needs a description`);
    }
  }
  const find = (name) => {
    const owner = ['OpeningDecisionStatus', 'OpeningOrigin', 'OpeningStatus', 'ShutdownEntry',
      'queueLogClose'].includes(name) ? 'fray::projects::ProjectRegistry' : 'fray::FrayManager';
    const doc = pages.find((entry) => entry.title === `${owner}::${name}`);
    assert.ok(doc, `Missing manager reference ${name}`);
    return doc;
  };
  assert.match(find('openProject').description, /Queue acceptance is not completion/);
  assert.match(find('openingDecisionStatus').description, /remains available after cancellation/);
  assert.match(find('requestShutdown').description, /without joining any worker/);
  assert.match(find('advanceShutdown').description, /stuck project can keep shutdown in progress/);
  assert.match(find('shutdown').description, /fallback joins its active local workers/);
  assert.match(find('state').description, /successful database switch also invalidates the reference/);
  assert.match(find('switchApplicationState').description, /without replacing active state on failure/);
  assert.match(find('queueLogClose').description, /rename can defer it/);
  assert.match(find('takePromptResponse').description, /independently.*consumed only once/);
  assert.match(find('close').description, /Acceptance is not completion/);
  for (const [name, fields] of [
    ['OpeningDecisionStatus', ['action', 'result']],
    ['OpeningOrigin', ['sender', 'senderId', 'requestId', 'creating']],
    ['OpeningStatus', ['path', 'result', 'origin', 'restoring', 'remainsOpen']],
    ['ShutdownEntry', ['entry', 'closeAttempted', 'cancelAttempted', 'threadsStopRequested', 'logStopping']],
  ]) {
    for (const field of fields) {
      const member = find(name).members?.find((item) => item.title.endsWith(`::${field}`));
      assert.ok(member && member.description !== 'No description supplied in the source.',
        `${name}::${field} needs a description`);
    }
  }
});
