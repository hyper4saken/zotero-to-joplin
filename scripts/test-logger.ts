import { config } from "../package.json";
import {
  appendLog,
  logDebug,
  logError,
  logInfo,
  logWarn,
} from "../src/utils/logger";

function assert(cond: unknown, msg: string): void {
  if (!cond) throw new Error(msg);
}

const LOG_ENABLED_PREF = `${config.prefsPrefix}.loggingEnabled`;
const prevZotero = (globalThis as any).Zotero;

try {
  let loggingEnabled = false;
  let storedLog = "";
  const debugMessages: string[] = [];

  (globalThis as any).Zotero = {
    Prefs: {
      get: (key: string) =>
        key === LOG_ENABLED_PREF ? loggingEnabled : undefined,
    },
    DataDirectory: { dir: "/tmp/zotero-test" },
    File: {
      pathToFile: (path: string) => path,
      getContentsAsync: async () => storedLog,
      putContentsAsync: async (_file: unknown, content: string) => {
        storedLog = content;
      },
    },
    debug: (message: string) => {
      debugMessages.push(message);
    },
  };

  // 1. Disabled file logging: debug/info stay quiet, warn/error mirror to Zotero.debug
  await logDebug("debug while disabled");
  await logInfo("info while disabled");
  assert(storedLog === "", "Should not write log file when disabled");
  assert(
    debugMessages.length === 0,
    "debug/info should not emit Zotero.debug when disabled",
  );

  await logWarn("warn\n  multiline");
  await logError("error happened");
  assert(storedLog === "", "Should still not write log file when disabled");
  assert(
    debugMessages.length === 2,
    `Expected 2 Zotero.debug messages for warn/error, got ${debugMessages.length}`,
  );
  assert(
    debugMessages[0] === "[Zotero to Joplin] [WARN] warn multiline",
    `Unexpected warn debug format: ${debugMessages[0]}`,
  );
  assert(
    debugMessages[1] === "[Zotero to Joplin] [ERROR] error happened",
    `Unexpected error debug format: ${debugMessages[1]}`,
  );

  // 2. Enabled file logging: writes formatted lines with normalized whitespace
  loggingEnabled = true;
  debugMessages.length = 0;

  await logDebug("startup complete");
  await logInfo("  export\n  finished  ");
  await appendLog("warn", "minor issue");
  await logError("fatal issue");
  await logError("wrapped error", new Error("boom"));

  const lines = storedLog.trim().split("\n");
  assert(lines.length === 5, `Expected 5 log lines, got ${lines.length}`);
  assert(
    /^\[\d{4}-\d{2}-\d{2}T.*Z\] \[DEBUG\] startup complete$/.test(lines[0]),
    `Unexpected debug line: ${lines[0]}`,
  );
  assert(
    /^\[\d{4}-\d{2}-\d{2}T.*Z\] \[INFO\] export finished$/.test(lines[1]),
    `Unexpected info line: ${lines[1]}`,
  );
  assert(
    /^\[\d{4}-\d{2}-\d{2}T.*Z\] \[WARN\] minor issue$/.test(lines[2]),
    `Unexpected warn line: ${lines[2]}`,
  );
  assert(
    /^\[\d{4}-\d{2}-\d{2}T.*Z\] \[ERROR\] fatal issue$/.test(lines[3]),
    `Unexpected error line: ${lines[3]}`,
  );
  assert(
    /^\[\d{4}-\d{2}-\d{2}T.*Z\] \[ERROR\] wrapped error: Error: boom/.test(
      lines[4],
    ),
    `Unexpected error-detail line: ${lines[4]}`,
  );
  assert(
    debugMessages.length === 3,
    `Expected warn/error debug mirror when enabled, got ${debugMessages.length}`,
  );

  // 3. Log rotation: > 2_000_000 chars keeps trailing 1_000_000 before appending
  storedLog = `${"a".repeat(1_500_000)}${"b".repeat(1_000_000)}`;
  await logInfo("after rotation");
  assert(
    storedLog.startsWith("b".repeat(100)),
    "Expected rotation to retain trailing bytes",
  );
  assert(
    !storedLog.includes("aaaa"),
    "Expected oldest log bytes to be rotated",
  );
  assert(
    storedLog.endsWith("[INFO] after rotation\n"),
    "Expected new entry appended after rotation",
  );

  // 4. Safe failure when Zotero globals are missing or throw
  (globalThis as any).Zotero = {
    Prefs: {
      get: () => {
        throw new Error("prefs unavailable");
      },
    },
    DataDirectory: { dir: "/tmp/zotero-test" },
    File: {
      pathToFile: () => {
        throw new Error("fs unavailable");
      },
    },
    debug: () => {
      throw new Error("debug unavailable");
    },
  };
  await logWarn("should not throw when Zotero throws");

  (globalThis as any).Zotero = undefined;
  await logError("should not throw when Zotero is undefined");
} finally {
  (globalThis as any).Zotero = prevZotero;
}

console.log("logger test: OK");
