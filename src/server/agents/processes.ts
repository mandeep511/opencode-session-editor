import { execFileSync } from "node:child_process";
import type { AgentId } from "../../shared/agents";

interface ProcessInfo {
  pid: number;
  name: string;
}

const CACHE_MS = 8_000;
let cache: { at: number; byAgent: Record<AgentId, ProcessInfo[]> } | null = null;

const PATTERNS: Record<AgentId, RegExp> = {
  opencode: /^opencode/i,
  claude: /^claude/i,
  codex: /^(codex|chatgpt\s*codex)/i,
};

function windowsProcesses(): ProcessInfo[] {
  try {
    const output = execFileSync(
      "powershell.exe",
      [
        "-NoProfile",
        "-NonInteractive",
        "-Command",
        'Get-Process -Name "opencode*","Claude*","claude*","Codex*","codex*" -ErrorAction SilentlyContinue | ForEach-Object { "$($_.Id),$($_.ProcessName)" }',
      ],
      { encoding: "utf8", timeout: 8000, windowsHide: true },
    );
    const out: ProcessInfo[] = [];
    for (const line of output.split(/\r?\n/)) {
      const match = line.trim().match(/^(\d+),(.+)$/);
      if (!match?.[1] || !match[2]) continue;
      out.push({ pid: Number(match[1]), name: match[2].trim() });
    }
    return out;
  } catch {
    return [];
  }
}

function unixProcesses(): ProcessInfo[] {
  try {
    const output = execFileSync("ps", ["-Ao", "pid=,args="], { encoding: "utf8", timeout: 8000 });
    const out: ProcessInfo[] = [];
    for (const line of output.split(/\r?\n/)) {
      const match = line.trim().match(/^(\d+)\s+(.+)$/);
      if (!match?.[1] || !match[2]) continue;
      const args = match[2];
      // A CLI launched through node still carries its bin name in argv.
      if (!/(^|[\s/])(claude|codex|opencode)(\s|$)/i.test(args) && !/(^|[\s/])(claude|codex|opencode)\.js(\s|$)/i.test(args)) {
        continue;
      }
      const name = args.split(/\s+/).find((part) => /(claude|codex|opencode)/i.test(part)) ?? args;
      out.push({ pid: Number(match[1]), name });
    }
    return out;
  } catch {
    return [];
  }
}

export function agentProcesses(force = false): Record<AgentId, ProcessInfo[]> {
  if (process.env.RECAST_IGNORE_AGENTS === "1") {
    return { opencode: [], claude: [], codex: [] };
  }
  if (!force && cache && Date.now() - cache.at < CACHE_MS) return cache.byAgent;
  const all = process.platform === "win32" ? windowsProcesses() : unixProcesses();
  const byAgent: Record<AgentId, ProcessInfo[]> = { opencode: [], claude: [], codex: [] };
  for (const item of all) {
    const base = item.name.replace(/\.exe$/i, "");
    for (const id of ["opencode", "claude", "codex"] as const) {
      if (PATTERNS[id].test(base)) byAgent[id].push({ ...item, name: base });
    }
  }
  cache = { at: Date.now(), byAgent };
  return byAgent;
}

export function clearAgentProcessCache(): void {
  cache = null;
}
