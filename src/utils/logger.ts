import { getPref } from "./prefs";

export type LogLevel = "debug" | "info" | "warn" | "error";

const MAX_LOG_BYTES = 2_000_000;
const KEEP_LOG_BYTES = 1_000_000;

function isEnabled(): boolean {
  try {
    return Boolean((getPref as any)("loggingEnabled"));
  } catch {
    return false;
  }
}

function formatLogError(error: unknown): string {
  return error instanceof Error ? error.stack || error.message : String(error);
}

function normalizeLogMessage(message: string, error?: unknown): string {
  const base = String(message || "");
  const full = error !== undefined ? `${base}: ${formatLogError(error)}` : base;
  return full.replace(/\s+/g, " ").trim();
}

function mirrorToZoteroDebug(level: LogLevel, message: string): void {
  if (level !== "warn" && level !== "error") return;
  try {
    if (typeof Zotero !== "undefined" && typeof Zotero.debug === "function") {
      Zotero.debug(`[Zotero to Joplin] [${level.toUpperCase()}] ${message}`);
    }
  } catch {
    // Debug console output must never break the plugin.
  }
}

export async function appendLog(
  level: LogLevel,
  message: string,
  error?: unknown,
): Promise<void> {
  const normalized = normalizeLogMessage(message, error);
  mirrorToZoteroDebug(level, normalized);
  if (!isEnabled()) return;
  try {
    const path = `${(Zotero as any).DataDirectory.dir}/zotero-joplin.log`;
    const file = (Zotero as any).File.pathToFile(path);
    let existing = "";
    try {
      existing = String((await Zotero.File.getContentsAsync(file)) || "");
    } catch {
      existing = "";
    }
    if (existing.length > MAX_LOG_BYTES) {
      existing = existing.slice(-KEEP_LOG_BYTES);
    }
    const line = `[${new Date().toISOString()}] [${level.toUpperCase()}] ${normalized}\n`;
    await Zotero.File.putContentsAsync(file, existing + line, "utf-8");
  } catch {
    // Logging must never break the plugin.
  }
}

export function logDebug(message: string, error?: unknown): Promise<void> {
  return appendLog("debug", message, error);
}

export function logInfo(message: string, error?: unknown): Promise<void> {
  return appendLog("info", message, error);
}

export function logWarn(message: string, error?: unknown): Promise<void> {
  return appendLog("warn", message, error);
}

export function logError(message: string, error?: unknown): Promise<void> {
  return appendLog("error", message, error);
}
