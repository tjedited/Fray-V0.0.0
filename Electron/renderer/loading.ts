/**
 * Runs the loading window interface and presents Engine startup progress.
 * @module
 */
import { IPCManager } from './ipc_manager';
import { gsap } from 'gsap';
import { createMessageHandler } from './message_handler';
import { BuildInfo, Command, LogEntry, LogEntryKind, MessageCategory, MessageType, PayloadType, ProcessKind,
  StartupProgress } from './message_schema';
import { buildFrame, processName } from './message';
import { createFrameBuilder } from '../shared/frame_builder';
import { LOADING_WINDOW_ID } from '../shared/window_ids';
import type { IncomingMessage } from '../shared/types';

const bridge = window.frayBridge;
if (!bridge) throw new Error('Loading window connection is unavailable: renderer bridge is missing.');
const buildName = document.getElementById('build-name');
const buildVersion = document.getElementById('build-version');
const startupLogs = document.querySelector<HTMLElement>('.startup-logs');
const progress = document.querySelector<HTMLElement>('.startup-progress');
const progressFill = document.querySelector<HTMLElement>('.startup-progress-fill');
const startupStatus = document.querySelector<HTMLElement>('.startup-status');
if (!buildName || !buildVersion || !startupLogs || !progress || !progressFill || !startupStatus)
  throw new Error('Loading window content elements are missing.');
const loadingBridge = bridge;
const nameElement = buildName;
const versionElement = buildVersion;
const logElement = startupLogs;
const progressElement = progress;
const fillElement = progressFill;
const statusElement = startupStatus;
const frames = createFrameBuilder(ProcessKind.PROCESS_KIND_ELECTRON_RENDERER, 1, buildFrame, processName, LOADING_WINDOW_ID);
let showIntentSent = false;
let currentProgress = 0;

/** Runs the logo introduction and connects its process bars to pointer and keyboard focus.
 * @returns Nothing; the Engine independently times the startup intro.
 */
function animateLogo(): void {
  const bars = Array.from(document.querySelectorAll<HTMLButtonElement>('.logo-bar'));
  const marks = bars.map((bar) => bar.querySelector<HTMLElement>('.logo-bar-mark'));
  const labels = Array.from(document.querySelectorAll<HTMLImageElement>('.logo-label'));
  const markGroup = document.querySelector<HTMLElement>('.logo-bars');
  const labelGroup = document.querySelector<HTMLElement>('.logo-labels');
  const fray = labels.find((label) => label.dataset.label === 'fray');
  if (bars.length !== 5 || marks.some((mark) => !mark) || !markGroup || !labelGroup || !fray ||
      bars.some((bar) => !labels.some((label) => label.dataset.label === bar.dataset.label)))
    throw new Error('Loading logo elements are missing.');
  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
  const labelX = markGroup.offsetWidth;
  const shadowX = labelX - 15;
  const shadowWidth = getComputedStyle(labelGroup).getPropertyValue('--logo-shadow-width');
  gsap.set(labelGroup, { '--logo-shadow-start': `${labelX}px` });
  let hovered: HTMLButtonElement | null = null;
  let focused: HTMLButtonElement | null = null;
  let active: HTMLButtonElement | null = null;
  const intro = gsap.timeline({ paused: true });
  let visibleLabel = fray;
  let labelTween: gsap.core.Tween | null = null;
  let wave: gsap.core.Timeline | null = null;

  /** Applies a hovered or focused bar and its matching label.
   * @param bar Active process bar, or null for the default Fray logo.
   * @returns Nothing.
   */
  const showBar = (bar: HTMLButtonElement | null): void => {
    if (active === bar && !intro.isActive()) return;
    if (intro.isActive()) intro.progress(1).kill();
    const wasWaving = wave !== null;
    wave?.kill();
    wave = null;
    const previous = active;
    active = bar;
    const duration = reducedMotion.matches ? 0 : 0.2;
    const labelDuration = reducedMotion.matches ? 0 : 0.45;
    gsap.to(marks, { opacity: (index: number) => bars[index] === bar ? 1 : 0.24,
      duration, ease: 'power2.out', overwrite: 'auto' });
    if (wasWaving) gsap.to(marks.filter((_, index) => bars[index] !== bar), { scaleY: 1,
      duration: reducedMotion.matches ? 0 : 0.2, ease: 'power1.in', overwrite: 'auto' });
    else if (previous) gsap.to(marks[bars.indexOf(previous)], { scaleY: 1,
      duration: reducedMotion.matches ? 0 : 0.2, ease: 'power1.in', overwrite: 'auto' });
    if (bar) gsap.to(marks[bars.indexOf(bar)], { scaleY: 1.25,
      duration: reducedMotion.matches ? 0 : 0.25, ease: 'power1.out', overwrite: 'auto' });
    const target = labels.find((label) => label.dataset.label === (bar?.dataset.label ?? 'fray'));
    if (!target) throw new Error('Loading logo label is missing.');
    labelTween?.kill();
    gsap.killTweensOf(labelGroup);
    if (reducedMotion.matches) {
      gsap.set(labelGroup, { '--logo-shadow-width': '0px' });
      gsap.set(labels, { opacity: 0, x: labelX });
      gsap.set(target, { opacity: 1 });
      visibleLabel = target;
      return;
    }
    if (visibleLabel !== target) {
      gsap.set(visibleLabel, { opacity: 0, x: shadowX });
      gsap.set(labelGroup, { '--logo-shadow-width': shadowWidth });
      visibleLabel = target;
    }
    gsap.to(labelGroup, { '--logo-shadow-width': '0px', duration: labelDuration, ease: 'power1.in' });
    labelTween = gsap.to(target, { opacity: 1, x: labelX, duration: labelDuration, ease: 'power1.out' });
  };

  for (const bar of bars) {
    bar.addEventListener('pointerenter', () => { hovered = bar; showBar(hovered); });
    bar.addEventListener('pointerdown', (event) => {
      if (event.button !== 0) return;
      event.preventDefault();
      focused?.blur();
    });
    bar.addEventListener('focus', () => { focused = bar; showBar(hovered ?? focused); });
    bar.addEventListener('blur', () => { if (focused === bar) focused = null; showBar(hovered ?? focused); });
  }
  markGroup.addEventListener('pointerleave', () => {
    const wasHovered = hovered !== null;
    hovered = null;
    showBar(focused);
    if (!wasHovered || focused || reducedMotion.matches) return;
    gsap.killTweensOf(marks);
    wave = gsap.timeline({ onComplete: () => { wave = null; } })
      .to(marks, { scaleY: 1.25, opacity: 1, duration: 0.35, stagger: 0.07, ease: 'power1.out', overwrite: 'auto' }, 0)
      .to(marks, { scaleY: 1, duration: 0.35, stagger: 0.07, ease: 'power1.in', overwrite: 'auto' }, 0.35)
      .to(marks, { opacity: 0.24, duration: 0.35, stagger: 0.07, ease: 'power2.out', overwrite: 'auto' }, 0.35);
  });
  reducedMotion.addEventListener('change', (event) => {
    if (!event.matches) return;
    if (intro.isActive()) intro.progress(1).kill();
    wave?.kill();
    wave = null;
    gsap.killTweensOf(marks);
    labelTween?.kill();
    gsap.killTweensOf(labels);
    gsap.killTweensOf(labelGroup);
    gsap.set(labelGroup, { '--logo-shadow-width': '0px' });
    const bar = hovered ?? focused;
    active = bar;
    const target = labels.find((label) => label.dataset.label === (bar?.dataset.label ?? 'fray'));
    if (!target) throw new Error('Loading logo label is missing.');
    visibleLabel = target;
    gsap.set(marks, { opacity: (index: number) => bars[index] === bar ? 1 : 0.24,
      scaleY: (index: number) => bars[index] === bar ? 1.25 : 1 });
    gsap.set(labels, { opacity: (index: number) => labels[index].dataset.label === (bar?.dataset.label ?? 'fray') ? 1 : 0, x: labelX });
  });
  if (reducedMotion.matches) {
    gsap.set(labelGroup, { '--logo-shadow-width': '0px' });
    gsap.set(marks, { opacity: 0.24, scaleY: 1 });
    gsap.set(labels, { x: labelX });
    gsap.set(fray, { opacity: 1 });
    return;
  }
  gsap.set(markGroup, { x: 60 });
  gsap.set(marks, { opacity: 0, height: 6, scaleY: 1 });
  gsap.set(marks[0], { opacity: 1 });
  gsap.set(labels, { x: shadowX });
  // The Engine's loadingIntroDuration must be at least as long as this timeline.
  intro.to(markGroup, { x: 0, duration: 1.5, ease: 'power2.out' }, 0.12)
    .to(marks[0], { height: 30, duration: 0.65, ease: 'power1.out' }, 0.31)
    .to(marks[0], { height: 24, duration: 0.35, ease: 'power1.in' }, 0.96)
    .to(marks.slice(1), { opacity: 1, duration: 0, stagger: 0.11 }, 0.4)
    .to(marks.slice(1), { height: 30, duration: 0.65, stagger: 0.11, ease: 'power1.out' }, 0.4)
    .to(marks.slice(1), { height: 24, duration: 0.35, stagger: 0.11, ease: 'power1.in' }, 1.05)
    .to(marks, { opacity: 0.24, duration: 0.35, stagger: 0.11, ease: 'power2.out' }, 1.02)
    .fromTo(fray, { opacity: 0, x: shadowX }, { opacity: 1, x: labelX, duration: 0.65, ease: 'power1.out' }, 1.1)
    .to(labelGroup, { '--logo-shadow-width': '0px', duration: 0.65, ease: 'power1.in' }, 1.1)
    .play();
}

animateLogo();

let ipc: IPCManager;
const messages = createMessageHandler((frame) => ipc.send(frame), (status) => console.error(status),
  undefined, bridge.windowId, false);

/** Applies Engine build information to the loading window and delegates other messages to the shared handler.
 * @param incoming Decoded message delivered by the Renderer router.
 * @sideEffects Updates loading-window text or logs a malformed command.
 */
function onMessage(incoming: IncomingMessage<Uint8Array>): void {
  const { prefix, header, payload } = incoming;
  if (prefix.category === MessageCategory.MESSAGE_CATEGORY_COMMAND && prefix.operationId === Command.COMMAND_STARTUP_PROGRESS) {
    try {
      if (loadingBridge.windowId !== LOADING_WINDOW_ID || prefix.senderKind !== ProcessKind.PROCESS_KIND_ENGINE ||
          prefix.senderId !== 0 || prefix.destinationKind !== ProcessKind.PROCESS_KIND_ELECTRON_RENDERER ||
          prefix.destinationId !== LOADING_WINDOW_ID || header.payloadType !== PayloadType.PAYLOAD_TYPE_PROTOBUF ||
          header.messageType !== MessageType.MESSAGE_TYPE_STARTUP_PROGRESS)
        throw new Error('Unexpected progress format or sender.');
      const update = StartupProgress.decode(payload);
      if (update.percent > 100 || update.percent < currentProgress)
        throw new Error('Startup progress is invalid or moved backward.');
      currentProgress = update.percent;
      progressElement.setAttribute('aria-valuenow', String(update.percent));
      fillElement.style.width = `${update.percent}%`;
      statusElement.textContent = update.status;
    } catch (error) {
      console.error(`Invalid startup progress: ${error instanceof Error ? error.message : String(error)}`);
    }
    return;
  }
  if (prefix.category === MessageCategory.MESSAGE_CATEGORY_COMMAND && prefix.operationId === Command.COMMAND_LOG_ENTRY) {
    try {
      if (prefix.senderKind !== ProcessKind.PROCESS_KIND_ENGINE || prefix.senderId !== 0 ||
          header.payloadType !== PayloadType.PAYLOAD_TYPE_PROTOBUF || header.messageType !== MessageType.MESSAGE_TYPE_LOG_ENTRY ||
          !((prefix.destinationKind === ProcessKind.PROCESS_KIND_ELECTRON_RENDERER && prefix.destinationId === LOADING_WINDOW_ID) ||
            (prefix.destinationKind === ProcessKind.PROCESS_KIND_MULTICAST &&
             header.recipients.some((recipient) => recipient.kind === ProcessKind.PROCESS_KIND_ELECTRON_RENDERER &&
               recipient.id === LOADING_WINDOW_ID))))
        throw new Error('Unexpected log format or sender.');
      const entry = LogEntry.decode(payload);
      if (entry.kind === LogEntryKind.LOG_ENTRY_KIND_LINE || entry.kind === LogEntryKind.LOG_ENTRY_KIND_SESSION) {
        logElement.textContent = `[${processName(entry.process)}] [${entry.level}] ${entry.text.replace(/[\r\n]+/g, ' ')}`;
      }
      messages.onMessage(incoming);
    } catch (error) {
      console.error(`Invalid startup log: ${error instanceof Error ? error.message : String(error)}`);
    }
    return;
  }
  if (prefix.category !== MessageCategory.MESSAGE_CATEGORY_COMMAND || prefix.operationId !== Command.COMMAND_LOADING_BUILD_INFO) {
    messages.onMessage(incoming);
    return;
  }
  try {
    if (loadingBridge.windowId !== LOADING_WINDOW_ID || prefix.senderKind !== ProcessKind.PROCESS_KIND_ENGINE ||
        prefix.senderId !== 0 || prefix.destinationKind !== ProcessKind.PROCESS_KIND_ELECTRON_RENDERER ||
        prefix.destinationId !== LOADING_WINDOW_ID || header.payloadType !== PayloadType.PAYLOAD_TYPE_PROTOBUF ||
        header.messageType !== MessageType.MESSAGE_TYPE_BUILD_INFO)
      throw new Error('Unexpected build information format or sender.');
    const info = BuildInfo.decode(payload);
    if (!info.name.trim() || !info.version.trim()) throw new Error('Build name or version is empty.');
    nameElement.textContent = info.name;
    versionElement.textContent = `version ${info.version}`;
    if (!showIntentSent) {
      ipc.send(frames.build({ destination: ProcessKind.PROCESS_KIND_ENGINE, operation: Command.COMMAND_LOADING_READY_TO_SHOW }));
      showIntentSent = true;
    }
  } catch (error) {
    console.error(`Invalid loading build information: ${error instanceof Error ? error.message : String(error)}`);
  }
}

ipc = new IPCManager(bridge, onMessage, messages.onReady, messages.onPeerReady);
