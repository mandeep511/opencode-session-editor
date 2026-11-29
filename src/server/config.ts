import os from "node:os";
import path from "node:path";
import fs from "node:fs";
import { z } from "zod";
import type { PublicConfig } from "../shared/types";

export const APP_NAME = "recast";
export const APP_VERSION = "0.2.0";
export const DEFAULT_PORT = 5177;

const ConfigSchema = z.object({
  db_path: z.string().optional(),
  author: z.string().default(() => os.userInfo().username || "user"),
  backup_policy: z
    .enum(["every-apply", "daily", "destructive", "never"])
    .default("every-apply"),
  backup_retention: z.number().int().min(1).max(100).default(8),
  swap_allowed: z.boolean().default(true),
  require_integrity_check: z.boolean().default(true),
  default_branch: z.string().min(1).max(80).default("main"),
  port: z.number().int().min(1024).max(65535).default(DEFAULT_PORT),
});

export type RecastConfig = z.infer<typeof ConfigSchema>;

export interface Paths {
  dataDir: string;
  repoDb: string;
  objectsDir: string;
  backupsDir: string;
  journalDir: string;
  logsDir: string;
  configFile: string;
  opencodeDb: string;
}

function homeDir(): string {
  return os.homedir();
}

export function defaultOpencodeDb(): string {
  if (process.env.RECAST_DB && process.env.RECAST_DB.trim()) {
    return path.resolve(process.env.RECAST_DB.trim());
  }
  return path.join(homeDir(), ".local", "share", "opencode", "opencode.db");
}

export function defaultDataDir(): string {
  if (process.env.RECAST_HOME && process.env.RECAST_HOME.trim()) {
    return path.resolve(process.env.RECAST_HOME.trim());
  }
  return path.join(homeDir(), ".local", "share", "recast");
}

export function ensureDirs(paths: Paths): void {
  for (const dir of [paths.dataDir, paths.objectsDir, paths.backupsDir, paths.journalDir, paths.logsDir]) {
    fs.mkdirSync(dir, { recursive: true });
  }
}

export function loadConfig(): { config: RecastConfig; paths: Paths } {
  const dataDir = defaultDataDir();
  const configFile = path.join(dataDir, "config.json");
  fs.mkdirSync(dataDir, { recursive: true });

  let raw: unknown = {};
  if (fs.existsSync(configFile)) {
    try {
      raw = JSON.parse(fs.readFileSync(configFile, "utf8"));
    } catch (error) {
      throw new Error(
        `Recast config could not be parsed: ${configFile}. Fix or delete the file. ${(error as Error).message}`,
        { cause: error },
      );
    }
  }

  const parsed = ConfigSchema.parse(raw);
  if (!parsed.db_path) {
    parsed.db_path = defaultOpencodeDb();
  }
  if (process.env.RECAST_PORT) {
    const envPort = Number(process.env.RECAST_PORT);
    if (Number.isInteger(envPort) && envPort >= 1024 && envPort <= 65535) parsed.port = envPort;
  }

  const paths: Paths = {
    dataDir,
    repoDb: path.join(dataDir, "recast.db"),
    objectsDir: path.join(dataDir, "objects"),
    backupsDir: path.join(dataDir, "backups"),
    journalDir: path.join(dataDir, "journal"),
    logsDir: path.join(dataDir, "logs"),
    configFile,
    opencodeDb: path.resolve(parsed.db_path),
  };
  ensureDirs(paths);
  return { config: parsed, paths };
}

export function writeConfig(paths: Paths, config: RecastConfig): void {
  const tmp = `${paths.configFile}.tmp-${process.pid}`;
  fs.writeFileSync(tmp, `${JSON.stringify(config, null, 2)}\n`, "utf8");
  fs.renameSync(tmp, paths.configFile);
}

export function publicConfig(config: RecastConfig): PublicConfig {
  return {
    db_path: config.db_path ?? defaultOpencodeDb(),
    author: config.author,
    backup_policy: config.backup_policy,
    backup_retention: config.backup_retention,
    swap_allowed: config.swap_allowed,
    require_integrity_check: config.require_integrity_check,
    default_branch: config.default_branch,
  };
}

export function isNetworkPath(p: string): boolean {
  return p.startsWith("\\\\") || p.startsWith("//");
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return "—";
  const units = ["B", "KB", "MB", "GB", "TB"];
  let value = bytes;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }
  return `${value >= 10 || unit === 0 ? Math.round(value) : value.toFixed(1)} ${units[unit]}`;
}

export function nowMs(): number {
  return Date.now();
}
