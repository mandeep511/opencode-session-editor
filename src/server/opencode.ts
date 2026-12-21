import { execFileSync, spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import type { OpenCodeProcess } from "../shared/types";
import { AppError } from "./errors";

let cache: { at: number; processes: OpenCodeProcess[] } | null = null;
const CACHE_MS = 10_000;

function isOpencodeName(name: string): boolean {
  const lower = name.toLowerCase().replace(/\.exe$/, "");
  return lower === "opencode" || lower.startsWith("opencode-") || lower === "opencode-cli";
}

function windowsProcesses(): OpenCodeProcess[] {
  // `tasklist` without a filter costs ~600 ms because it formats every process
  // on the machine. Get-Process with a name wildcard only materialises the
  // handful we care about and finishes in a fraction of that. If PowerShell is
  // unavailable, fall back to a filtered tasklist for the desktop executable.
  try {
    const output = execFileSync(
      "powershell.exe",
      [
        "-NoProfile",
        "-NonInteractive",
        "-Command",
        'Get-Process -Name opencode* -ErrorAction SilentlyContinue | ForEach-Object { "$($_.Id),$($_.ProcessName)" }',
      ],
      { encoding: "utf8", timeout: 8000, windowsHide: true },
    );
    const processes: OpenCodeProcess[] = [];
    for (const line of output.split(/\r?\n/)) {
      const match = line.trim().match(/^(\d+),(.+)$/);
      if (!match) continue;
      const pid = Number(match[1]);
      const name = match[2]!.trim();
      if (!Number.isInteger(pid) || !isOpencodeName(name)) continue;
      processes.push({ pid, name: name.replace(/\.exe$/i, ""), path: null });
    }
    return processes;
  } catch {
    const processes: OpenCodeProcess[] = [];
    try {
      const output = execFileSync("tasklist", ["/FI", "IMAGENAME eq opencode.exe", "/FO", "CSV", "/NH"], {
        encoding: "utf8",
        timeout: 8000,
        windowsHide: true,
      });
      for (const line of output.split(/\r?\n/)) {
        const match = line.match(/^"([^"]+)","(\d+)"/);
        if (!match?.[1] || !match[2]) continue;
        if (!isOpencodeName(match[1])) continue;
        processes.push({ pid: Number(match[2]), name: match[1].replace(/\.exe$/i, ""), path: null });
      }
    } catch {
      // Process enumeration is best-effort. A failure means "unknown", never a
      // reason to claim the database is safe to swap.
    }
    return processes;
  }
}

export function detectProcesses(force = false): OpenCodeProcess[] {
  if (process.env.NODE_ENV === "test" && process.env.RECAST_IGNORE_OPENCODE === "1") {
    return [];
  }
  if (!force && cache && Date.now() - cache.at < CACHE_MS) return cache.processes;
  const processes = process.platform === "win32" ? windowsProcesses() : unixProcesses();
  cache = { at: Date.now(), processes };
  return processes;
}

/** Populates the process cache before the first status request. */
export function prewarmProcessCache(): void {
  try { detectProcesses(true); } catch { /* best-effort */ }
}

function unixProcesses(): OpenCodeProcess[] {
  const processes: OpenCodeProcess[] = [];
  try {
    const output = execFileSync("ps", ["-Ao", "pid=,comm=,args="], {
      encoding: "utf8",
      timeout: 8000,
    });
    for (const line of output.split(/\r?\n/)) {
      const match = line.trim().match(/^(\d+)\s+(\S+)\s*(.*)$/);
      if (!match) continue;
      const pid = match[1];
      const comm = match[2];
      const args = match[3] ?? "";
      if (!pid || !comm) continue;
      if (!isOpencodeName(comm) && !/(^|\/)opencode(\s|$)/i.test(args)) continue;
      processes.push({ pid: Number(pid), name: comm, path: null });
    }
  } catch {
    // best-effort
  }
  return processes;
}

export function opencodeRunning(): boolean {
  return detectProcesses().length > 0;
}

export type OpenCodeLayout = "bun" | "legacy";

export interface OpenCodeExecutable {
  executable: string;
  layout: OpenCodeLayout;
}

const DESKTOP_EXE_NAMES = ["opencode-desktop.exe", "OpenCode.exe", "opencode.exe"];

function installRoots(): string[] {
  const local = process.env.LOCALAPPDATA ?? "";
  const programFiles = process.env.PROGRAMFILES ?? "";
  const roots: string[] = [];
  const desktopDir = local ? path.join(local, "Programs", "ai.opencode.desktop") : "";
  if (desktopDir) {
    // The Bun-based installer records its real root here. Older builds do not.
    try {
      const install = JSON.parse(fs.readFileSync(path.join(desktopDir, "install.json"), "utf8")) as { root?: unknown };
      if (typeof install.root === "string" && install.root) roots.push(install.root);
    } catch {
      // No install manifest; the standard locations below still cover both layouts.
    }
    roots.push(desktopDir);
  }
  if (local) {
    roots.push(path.join(local, "Programs", "OpenCode"));
    roots.push(path.join(local, "Programs", "opencode"));
  }
  if (programFiles) {
    roots.push(path.join(programFiles, "OpenCode"));
    roots.push(path.join(programFiles, "opencode"));
  }
  return roots;
}

/**
 * Every known desktop executable location, newest layout first. Legacy builds
 * ship OpenCode.exe; the Bun-based desktop ships opencode-desktop.exe in the
 * same folder. Both are checked so upgrades and downgrades keep working.
 */
export function desktopExecutableCandidates(): string[] {
  if (process.platform !== "win32") return [];
  const seen = new Set<string>();
  const candidates: string[] = [];
  for (const root of installRoots()) {
    for (const name of DESKTOP_EXE_NAMES) {
      const candidate = path.join(root, name);
      const key = candidate.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      candidates.push(candidate);
    }
  }
  return candidates;
}

function runningDesktopExecutable(): string | null {
  if (process.platform !== "win32") return null;
  try {
    const output = execFileSync(
      "powershell.exe",
      [
        "-NoProfile",
        "-NonInteractive",
        "-Command",
        "Get-CimInstance Win32_Process -Filter \"Name LIKE 'opencode%'\" | ForEach-Object { \"$($_.Name)|$($_.ExecutablePath)\" }",
      ],
      { encoding: "utf8", timeout: 8000, windowsHide: true },
    );
    for (const line of output.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed) continue;
      const separator = trimmed.indexOf("|");
      if (separator < 0) continue;
      const name = trimmed.slice(0, separator);
      const executable = trimmed.slice(separator + 1).trim();
      if (!executable) continue;
      // CLI and pty helpers are not the window we relaunch.
      if (/^opencode-(cli|pty)\.exe$/i.test(name)) continue;
      if (!/^opencode(-desktop)?\.exe$/i.test(name)) continue;
      if (fs.existsSync(executable)) return executable;
    }
  } catch {
    // Fall through to the known install locations.
  }
  return null;
}

function layoutFor(executable: string): OpenCodeLayout {
  if (path.basename(executable).toLowerCase() === "opencode-desktop.exe") return "bun";
  try {
    const dir = path.dirname(executable);
    if (fs.existsSync(path.join(dir, "opencode-desktop.dll")) || fs.existsSync(path.join(dir, "opencode-desktop.exe"))) {
      return "bun";
    }
  } catch {
    // Missing sibling is simply the legacy layout.
  }
  return "legacy";
}

export function findDesktopExecutable(): OpenCodeExecutable | null {
  if (process.platform !== "win32") return null;
  const running = runningDesktopExecutable();
  if (running) return { executable: running, layout: layoutFor(running) };
  for (const candidate of desktopExecutableCandidates()) {
    try {
      if (fs.existsSync(candidate)) return { executable: candidate, layout: layoutFor(candidate) };
    } catch {
      // keep looking
    }
  }
  return null;
}

/**
 * Build the detached Windows restart script. Legacy OpenCode is one desktop
 * process; the Bun-based app splits into opencode-desktop (window) and
 * opencode-cli (the `serve --service` backend). Both have to stop for cached
 * rows to clear. opencode-pty is left alone on purpose: its shells may host
 * Recast itself, and killing it is not needed to refresh the UI.
 */
export function buildRestartScript(executable: string): string {
  const escaped = executable.replace(/'/g, "''");
  return [
    "$ErrorActionPreference = 'SilentlyContinue'",
    // Let the HTTP response and toast reach the browser before its window closes.
    "Start-Sleep -Milliseconds 800",
    "$desktop = @('OpenCode', 'opencode-desktop', 'opencode')",
    "Get-Process -Name $desktop | ForEach-Object { $_.CloseMainWindow() | Out-Null }",
    "$deadline = (Get-Date).AddSeconds(4)",
    "while ((Get-Date) -lt $deadline -and (Get-Process -Name $desktop)) { Start-Sleep -Milliseconds 250 }",
    "Get-Process -Name $desktop | Stop-Process -Force",
    "Start-Sleep -Milliseconds 300",
    "Get-Process -Name 'opencode-cli' | Stop-Process -Force",
    "Start-Sleep -Milliseconds 500",
    `Start-Process -FilePath '${escaped}'`,
  ].join("; ");
}

/**
 * Restart OpenCode in a detached shell so the restart survives our own process
 * being killed by it. Never call this automatically: the user's active session
 * lives inside the application being restarted.
 */
export function scheduleRestart(): { executable: string; layout: OpenCodeLayout; scheduled: true } {
  if (process.platform !== "win32") {
    throw new AppError("RESTART_UNSUPPORTED", "Automatic restart is only implemented on Windows.", {
      status: 501,
      hint: "Quit OpenCode and open it again manually.",
    });
  }
  const found = findDesktopExecutable();
  if (!found) {
    throw new AppError("RESTART_NOT_FOUND", "Recast could not find the OpenCode desktop executable.", {
      status: 404,
      hint: "Restart OpenCode manually. Recast never guesses an executable path.",
    });
  }
  const child = spawn(
    "powershell.exe",
    ["-NoProfile", "-WindowStyle", "Hidden", "-Command", buildRestartScript(found.executable)],
    { detached: true, stdio: "ignore", windowsHide: true },
  );
  child.unref();
  return { ...found, scheduled: true };
}

export function clearProcessCache(): void {
  cache = null;
}
