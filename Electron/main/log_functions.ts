/**
 * Formats and prints Main and Engine-labeled diagnostic messages.
 * Local diagnostics must remain visible while eligible Electron lines are also forwarded to the Engine.
 * The formatter prints labeled lines and invokes an installed sink under a recursion guard, like a clerk
 * writing a local copy before handing another to a central archive. See {@link setSink} and {@link printf}.
 * @module
 */

/** ANSI sequence that resets terminal formatting. */
const ANSI_RESET = "\x1b[0m";
/** ANSI foreground sequence used for Electron log labels. */
const ANSI_FG_YELLOW = "\x1b[33m";
/** ANSI foreground sequence used for Engine log labels. */
const ANSI_FG_BLUE = "\x1b[34m";
/** ANSI background sequence used for informational level labels. */
const ANSI_BG_WHITE = "\x1b[47m";
/** ANSI background sequence used for warning level labels. */
const ANSI_BG_ORANGE = "\x1b[48;5;208m";
/** ANSI background sequence used for error level labels. */
const ANSI_BG_RED = "\x1b[41m";
/** ANSI background sequence used for fatal level labels. */
const ANSI_BG_MAGENTA = "\x1b[45m";

/**
 * Format the current local time as HH:MM:SS.mmm.
 * @returns The formatted timestamp.
 */
function getTime(): string {
    const now = new Date();
    const h = String(now.getHours()).padStart(2, '0');
    const m = String(now.getMinutes()).padStart(2, '0');
    const s = String(now.getSeconds()).padStart(2, '0');
    const ms = String(now.getMilliseconds()).padStart(3, '0');
    return `${h}:${m}:${s}.${ms}`;
}

/** Callback that forwards a printed log level and its formatted message.
 * @param level Severity label supplied to the sink.
 * @param message Formatted text printed by the logger.
 * @param consoleVisible Whether the line may be shown in the Console.
 */
type Sink = (level: string, message: string, consoleVisible: boolean) => void;
/** Optional destination invoked for eligible Electron log output. */
let sink: Sink | undefined;
/** Prevents recursive forwarding while a sink is handling a log line. */
let inSink = false;

/** Set the optional destination for Electron logs after local printing.
 * Main installs a sink after it can create Engine log frames; the logger stores the callback locally,
 * like adding a forwarding address. See {@link printf} for guarded invocation.
 * @param next Forwarding callback to install, or undefined to disable forwarding.
 * @returns Nothing; forwarding runs synchronously when an eligible line is printed.
 */
function setSink(next: Sink | undefined): void {
    sink = next;
}

/** Run work without forwarding its log lines, restoring the previous guard afterward.
 * Messages already forwarded elsewhere must not create duplicates or recursive logs.
 * It temporarily sets the same guard used by the sink, like marking a copy as already delivered.
 * See {@link printf} for ordinary forwarding.
 * @param run Work whose output has already reached the Engine by another route.
 * @returns Nothing; exceptions propagate after the guard is restored.
 */
function withoutSink(run: () => void): void {
    const previous = inSink;
    inSink = true;
    try {
        run();
    } finally {
        inSink = previous;
    }
}

/**
 * Print a timestamped, colored line and forward eligible Electron output to its sink.
 * One formatter keeps local diagnostics and forwarded content consistent.
 * It prints first and invokes the sink only for Electron lines outside the guard, like keeping a
 * local receipt before forwarding a copy. See {@link withoutSink} for suppressing forwarding.
 * @param PID Process identifier shown in the label.
 * @param PIDColor ANSI color sequence for the process label.
 * @param level Short severity label shown in the line and passed to the sink.
 * @param levelColor ANSI background sequence for the severity label.
 * @param message Already-formatted text to print and optionally forward.
 * @param consoleVisible Whether the line may be shown in the Console.
 * @returns Nothing; writes to the console and may synchronously invoke the sink.
 */
function printf(PID: string, PIDColor: string, level: string, levelColor: string, message: string, consoleVisible = true): void {
    const time = getTime();
    console.log(
        `[${time}] ` +
        `[${PIDColor}${PID}${ANSI_RESET}] ` +
        `[${levelColor}${level}${ANSI_RESET}] ` +
        `${message}`
    );
    if (sink && PID === "ELC" && !inSink) {
        inSink = true;
        try {
            sink(level, message, consoleVisible);
        } finally {
            inSink = false;
        }
    }
}

/** Print an informational Electron log line.
 * @param fmt printf-style message template.
 * @param args Values inserted into supported format tokens in order.
 * @returns Nothing; prints synchronously, and only Electron-labeled lines may be sent to the configured sink.
 */
function electronInfo(fmt: string, ...args: unknown[]): void {
    printf("ELC", ANSI_FG_YELLOW, "INF", ANSI_BG_WHITE, format(fmt, ...args));
}
/** Print an informational line that is persisted but not displayed in the Console.
 * @param fmt printf-style message template.
 * @param args Values inserted into supported format tokens in order.
 * @returns Nothing; forwards the line with Console delivery disabled.
 */
function electronLogOnlyInfo(fmt: string, ...args: unknown[]): void {
    printf("ELC", ANSI_FG_YELLOW, "INF", ANSI_BG_WHITE, format(fmt, ...args), false);
}
/** Print a warning Electron log line.
 * @param fmt printf-style message template.
 * @param args Values inserted into supported format tokens in order.
 * @returns Nothing; prints synchronously, and only Electron-labeled lines may be sent to the configured sink.
 */
function electronWarn(fmt: string, ...args: unknown[]): void {
    printf("ELC", ANSI_FG_YELLOW, "WRN", ANSI_BG_ORANGE, format(fmt, ...args));
}
/** Print an error Electron log line.
 * @param fmt printf-style message template.
 * @param args Values inserted into supported format tokens in order.
 * @returns Nothing; prints synchronously, and only Electron-labeled lines may be sent to the configured sink.
 */
function electronError(fmt: string, ...args: unknown[]): void {
    printf("ELC", ANSI_FG_YELLOW, "ERR", ANSI_BG_RED, format(fmt, ...args));
}
/** Print a fatal Electron log line.
 * @param fmt printf-style message template.
 * @param args Values inserted into supported format tokens in order.
 * @returns Nothing; prints synchronously, and only Electron-labeled lines may be sent to the configured sink.
 */
function electronFatal(fmt: string, ...args: unknown[]): void {
    printf("ELC", ANSI_FG_YELLOW, "FTL", ANSI_BG_MAGENTA, format(fmt, ...args));
}
/** Print an informational Engine-labeled log line.
 * @param fmt printf-style message template.
 * @param args Values inserted into supported format tokens in order.
 * @returns Nothing; prints synchronously as Engine output and is not forwarded to the Electron sink.
 */
function engineInfo(fmt: string, ...args: unknown[]): void {
    printf("ENG", ANSI_FG_BLUE, "INF", ANSI_BG_WHITE, format(fmt, ...args));
}
/** Print a warning Engine-labeled log line.
 * @param fmt printf-style message template.
 * @param args Values inserted into supported format tokens in order.
 * @returns Nothing; prints synchronously as Engine output and is not forwarded to the Electron sink.
 */
function engineWarn(fmt: string, ...args: unknown[]): void {
    printf("ENG", ANSI_FG_BLUE, "WRN", ANSI_BG_ORANGE, format(fmt, ...args));
}
/** Print an error Engine-labeled log line.
 * @param fmt printf-style message template.
 * @param args Values inserted into supported format tokens in order.
 * @returns Nothing; prints synchronously as Engine output and is not forwarded to the Electron sink.
 */
function engineError(fmt: string, ...args: unknown[]): void {
    printf("ENG", ANSI_FG_BLUE, "ERR", ANSI_BG_RED, format(fmt, ...args));
}
/** Print a fatal Engine-labeled log line.
 * @param fmt printf-style message template.
 * @param args Values inserted into supported format tokens in order.
 * @returns Nothing; prints synchronously as Engine output and is not forwarded to the Electron sink.
 */
function engineFatal(fmt: string, ...args: unknown[]): void {
    printf("ENG", ANSI_FG_BLUE, "FTL", ANSI_BG_MAGENTA, format(fmt, ...args));
}

/**
 * Replace printf-style %s, %d, %i, and %f tokens from left to right.
 * @param fmt Format string containing supported tokens.
 * @param args Values substituted into tokens in encounter order.
 * @returns Formatted text; unmatched tokens stringify to `undefined`.
 */
function format(fmt: string, ...args: unknown[]): string {
    let i = 0;
    return fmt.replace(/%[sdif]/g, () => String(args[i++]));
}

export {
    setSink,
    withoutSink,
    electronInfo,
    electronLogOnlyInfo,
    electronWarn,
    electronError,
    electronFatal,
    engineInfo,
    engineWarn,
    engineError,
    engineFatal
};