import fs from "node:fs";
import os from "node:os";
import path from "node:path";

export interface AgentPathSet {
  home: string;
  opencodeDb: string;
  claudeHome: string;
  claudeDesktop: string[];
  claudePackages: string[];
  codexHome: string;
  codexDesktop: string[];
  codexPackages: string[];
  cli: Record<"claude" | "codex" | "opencode", string | null>;
}

function envPath(name: string): string | null {
  const value = process.env[name];
  return value && value.trim() ? path.resolve(value.trim()) : null;
}

function unique(paths: (string | null | undefined)[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const value of paths) {
    if (!value) continue;
    const key = process.platform === "win32" ? value.toLowerCase() : value;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(value);
  }
  return out;
}

function exists(candidate: string): boolean {
  try {
    return fs.existsSync(candidate);
  } catch {
    return false;
  }
}

function pathBinary(name: string): string | null {
  const exts = process.platform === "win32" ? [".exe", ".cmd", ".bat", ""] : [""];
  const dirs = (process.env.PATH ?? "").split(path.delimiter).filter(Boolean);
  for (const dir of dirs) {
    for (const ext of exts) {
      const candidate = path.join(dir, `${name}${ext}`);
      if (exists(candidate)) return candidate;
    }
  }
  return null;
}

function wellKnownBinary(name: string): string | null {
  const home = os.homedir();
  const candidates =
    process.platform === "win32"
      ? [
          path.join(home, ".local", "bin", `${name}.exe`),
          path.join(home, "AppData", "Roaming", "npm", `${name}.cmd`),
          path.join(home, "AppData", "Local", "Programs", name, `${name}.exe`),
          path.join(process.env.LOCALAPPDATA ?? "", "Programs", name, `${name}.exe`),
        ]
      : process.platform === "darwin"
        ? [
            path.join(home, ".local", "bin", name),
            path.join("/opt/homebrew/bin", name),
            path.join("/usr/local/bin", name),
          ]
        : [
            path.join(home, ".local", "bin", name),
            path.join("/usr/local/bin", name),
            path.join("/usr/bin", name),
          ];
  return candidates.find(exists) ?? pathBinary(name);
}

function desktopCandidates(vendor: "Claude" | "Codex"): string[] {
  const home = os.homedir();
  if (process.platform === "win32") {
    return [
      process.env.APPDATA ? path.join(process.env.APPDATA, vendor) : null,
      process.env.LOCALAPPDATA ? path.join(process.env.LOCALAPPDATA, vendor) : null,
      process.env.LOCALAPPDATA ? path.join(process.env.LOCALAPPDATA, "Programs", vendor) : null,
    ].filter((value): value is string => Boolean(value));
  }
  if (process.platform === "darwin") {
    return [
      path.join(home, "Library", "Application Support", vendor),
      path.join(home, "Library", "Application Support", "OpenAI", vendor),
    ];
  }
  return [
    path.join(home, ".config", vendor),
    path.join(home, ".config", vendor.toLowerCase()),
    path.join(home, ".local", "share", vendor),
  ];
}

interface PackageHit {
  family: string;
  data: string[];
}

/**
 * Microsoft Store apps keep their profile in a virtualised package directory.
 * The package family name is publisher-specific, so discover it instead of
 * hard-coding one hash.
 */
function storePackages(): { claude: PackageHit[]; codex: PackageHit[] } {
  if (process.platform !== "win32" || !process.env.LOCALAPPDATA) return { claude: [], codex: [] };
  const base = path.join(process.env.LOCALAPPDATA, "Packages");
  let names: string[] = [];
  try {
    names = fs.readdirSync(base);
  } catch {
    return { claude: [], codex: [] };
  }
  const claude: PackageHit[] = [];
  const codex: PackageHit[] = [];
  for (const family of names) {
    const isClaude = /^claude_/i.test(family) || /anthropic/i.test(family);
    const isCodex = /^codex_/i.test(family) || /^openai.*codex/i.test(family);
    if (!isClaude && !isCodex) continue;
    const packageDir = path.join(base, family);
    const data = unique([
      path.join(packageDir, "LocalCache", "Roaming", isClaude ? "Claude" : "Codex"),
      path.join(packageDir, "LocalCache", "Roaming", "OpenAI", "Codex"),
      path.join(packageDir, "LocalCache", "Local", isClaude ? "Claude" : "Codex"),
      path.join(packageDir, "LocalState"),
    ]).filter(exists);
    (isClaude ? claude : codex).push({ family, data });
  }
  return { claude, codex };
}

export function agentPaths(): AgentPathSet {
  const home = os.homedir();
  const packages = storePackages();
  const claudeHome = envPath("RECAST_CLAUDE_HOME") ?? envPath("CLAUDE_CONFIG_DIR") ?? path.join(home, ".claude");
  const codexHome = envPath("RECAST_CODEX_HOME") ?? envPath("CODEX_HOME") ?? path.join(home, ".codex");
  const claudeDesktop = unique([
    ...desktopCandidates("Claude"),
    ...packages.claude.flatMap((hit) => hit.data),
  ]);
  const codexDesktop = unique([
    ...desktopCandidates("Codex"),
    ...packages.codex.flatMap((hit) => hit.data),
  ]);
  return {
    home,
    opencodeDb: envPath("RECAST_DB") ?? path.join(home, ".local", "share", "opencode", "opencode.db"),
    claudeHome,
    claudeDesktop,
    claudePackages: packages.claude.map((hit) => hit.family),
    codexHome,
    codexDesktop,
    codexPackages: packages.codex.map((hit) => hit.family),
    cli: {
      claude: wellKnownBinary("claude"),
      codex: wellKnownBinary("codex"),
      opencode: wellKnownBinary("opencode"),
    },
  };
}

export function readBytes(file: string): number | null {
  try {
    return fs.statSync(file).size;
  } catch {
    return null;
  }
}

export function isWritable(target: string): boolean {
  try {
    fs.accessSync(target, fs.constants.W_OK);
    return true;
  } catch {
    return false;
  }
}

/** Pick the highest-versioned file in a family such as state_5.sqlite. */
export function newestNumbered(dir: string, prefix: string, suffix: string): string | null {
  let best: { version: number; file: string } | null = null;
  try {
    for (const name of fs.readdirSync(dir)) {
      if (!name.startsWith(prefix) || !name.endsWith(suffix)) continue;
      const middle = name.slice(prefix.length, name.length - suffix.length);
      if (!/^\d+$/.test(middle)) continue;
      const version = Number(middle);
      if (!best || version > best.version) best = { version, file: path.join(dir, name) };
    }
  } catch {
    return null;
  }
  return best?.file ?? null;
}
