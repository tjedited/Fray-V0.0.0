/* log_manager.js */

const ANSI_RESET = "\x1b[0m";
const ANSI_FG_YELLOW = "\x1b[33m";
const ANSI_FG_BLUE = "\x1b[34m";
const ANSI_BG_WHITE = "\x1b[47m";
const ANSI_BG_ORANGE = "\x1b[48;5;208m";
const ANSI_BG_RED = "\x1b[41m";
const ANSI_BG_MAGENTA = "\x1b[45m";

/**
 * Get the current time formatted as HH:MM:SS.mmm.
 * @returns {string} The formatted time.
 */
function getTime(): string {
    const now = new Date();
    const h = String(now.getHours()).padStart(2, '0');
    const m = String(now.getMinutes()).padStart(2, '0');
    const s = String(now.getSeconds()).padStart(2, '0');
    const ms = String(now.getMilliseconds()).padStart(3, '0');
    return `${h}:${m}:${s}.${ms}`;
}

type Sink = (level: string, message: string) => void;
let sink: Sink | undefined;
let inSink = false;

/** Receives every line Electron prints about itself after it prints. A line logged while the sink runs is printed only. */
function setSink(next: Sink | undefined): void {
    sink = next;
}

/** Runs a function whose log lines are printed only, because they already reached the Engine another way. */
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
 * Print a formatted log line with PID, level, and colors.
 * @param {string} PID Process identifier (e.g., "ENG", "ELC").
 * @param {string} PIDColor ANSI color code for the PID label.
 * @param {string} level Log level label (e.g., "INF", "WRN").
 * @param {string} levelColor ANSI color code for the level block.
 * @param {string} message The formatted message string.
 * @returns {void}
 */
function printf(PID: string, PIDColor: string, level: string, levelColor: string, message: string): void {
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
            sink(level, message);
        } finally {
            inSink = false;
        }
    }
}

function electronInfo(fmt: string, ...args: unknown[]): void {
    printf("ELC", ANSI_FG_YELLOW, "INF", ANSI_BG_WHITE, format(fmt, ...args));
}
function electronWarn(fmt: string, ...args: unknown[]): void {
    printf("ELC", ANSI_FG_YELLOW, "WRN", ANSI_BG_ORANGE, format(fmt, ...args));
}
function electronError(fmt: string, ...args: unknown[]): void {
    printf("ELC", ANSI_FG_YELLOW, "ERR", ANSI_BG_RED, format(fmt, ...args));
}
function electronFatal(fmt: string, ...args: unknown[]): void {
    printf("ELC", ANSI_FG_YELLOW, "FTL", ANSI_BG_MAGENTA, format(fmt, ...args));
}
function engineInfo(fmt: string, ...args: unknown[]): void {
    printf("ENG", ANSI_FG_BLUE, "INF", ANSI_BG_WHITE, format(fmt, ...args));
}
function engineWarn(fmt: string, ...args: unknown[]): void {
    printf("ENG", ANSI_FG_BLUE, "WRN", ANSI_BG_ORANGE, format(fmt, ...args));
}
function engineError(fmt: string, ...args: unknown[]): void {
    printf("ENG", ANSI_FG_BLUE, "ERR", ANSI_BG_RED, format(fmt, ...args));
}
function engineFatal(fmt: string, ...args: unknown[]): void {
    printf("ENG", ANSI_FG_BLUE, "FTL", ANSI_BG_MAGENTA, format(fmt, ...args));
}

/**
 * Simple printf-style formatter supporting %s, %d, %i, %f tokens.
 * Tokens are replaced left-to-right by provided args.
 * @param {string} fmt Format string containing tokens.
 * @param {...any} args Values to insert into tokens.
 * @returns {string} The formatted string.
 */
function format(fmt: string, ...args: unknown[]): string {
    let i = 0;
    return fmt.replace(/%[sdif]/g, () => String(args[i++]));
}

export {
    setSink,
    withoutSink,
    electronInfo,
    electronWarn,
    electronError,
    electronFatal,
    engineInfo,
    engineWarn,
    engineError,
    engineFatal
};