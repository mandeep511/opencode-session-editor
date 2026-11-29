import { execFileSync, spawn } from "node:child_process";
import fs from "node:fs";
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

export function findDesktopExecutable(): string | null {
  if (process.platform !== "win32") return null;
  const candidates = [
    `${process.env.LOCALAPPDATA ?? ""}\\Programs\\ai.opencode.desktop\\OpenCode.exe`,
    `${process.env.LOCALAPPDATA ?? ""}\\Programs\\OpenCode\\OpenCode.exe`,
    `${process.env.PROGRAMFILES ?? ""}\\OpenCode\\OpenCode.exe`,
  ];
  for (const candidate of candidates) {
    try {
      if (candidate && fs.existsSync(candidate)) return candidate;
    } catch {
      // keep looking
    }
  }
  try {
    const output = execFileSync(
      "powershell.exe",
      ["-NoProfile", "-Command", "Get-Process -Name OpenCode -ErrorAction SilentlyContinue | Select-Object -First 1 -ExpandProperty Path"],
      { encoding: "utf8", timeout: 10000, windowsHide: true },
    ).trim();
    return output && fs.existsSync(output) ? output : null;
  } catch {
    return null;
  }
}

/**
 * Restart OpenCode in a detached shell so the restart survives our own process
 * being killed by it. Never call this automatically: the user's active session
 * lives inside the application being restarted.
 */
export function scheduleRestart(): { executable: string; scheduled: true } {
  if (process.platform !== "win32") {
    throw new AppError("RESTART_UNSUPPORTED", "Automatic restart is only implemented on Windows.", {
      status: 501,
      hint: "Quit OpenCode and open it again manually.",
    });
  }
  const executable = findDesktopExecutable();
  if (!executable) {
    throw new AppError("RESTART_NOT_FOUND", "Recast could not find the OpenCode desktop executable.", {
      status: 404,
      hint: "Restart OpenCode manually. Recast never guesses an executable path.",
    });
  }
  const escaped = executable.replace(/'/g, "''");
  const script = [
    "Start-Sleep -Milliseconds 900",
    "Get-Process -Name OpenCode -ErrorAction SilentlyContinue | ForEach-Object { $_.CloseMainWindow() | Out-Null }",
    "Start-Sleep -Seconds 3",
    "Get-Process -Name OpenCode -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue",
    "Start-Sleep -Milliseconds 600",
    `Start-Process -FilePath '${escaped}'`,
  ].join("; ");
  const child = spawn(
    "powershell.exe",
    ["-NoProfile", "-WindowStyle", "Hidden", "-Command", script],
    { detached: true, stdio: "ignore", windowsHide: true },
  );
  child.unref();
  return { executable, scheduled: true };
}

export function clearProcessCache(): void {
  cache = null;
}
