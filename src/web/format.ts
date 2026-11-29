import type { Json } from "../shared/types";

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 B";
  const units = ["B", "KB", "MB", "GB", "TB"];
  let value = bytes;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }
  return `${value >= 10 || unit === 0 ? Math.round(value) : value.toFixed(1)} ${units[unit]}`;
}

export function formatCount(value: number): string {
  return new Intl.NumberFormat(undefined).format(value);
}

export function formatCost(value: number): string {
  if (!Number.isFinite(value)) return "$0.00";
  if (value > 0 && value < 0.01) return `$${value.toFixed(4)}`;
  return `$${value.toFixed(2)}`;
}

export function formatTime(ms: number | null | undefined): string {
  if (!ms) return "—";
  const date = new Date(ms);
  return `${String(date.getHours()).padStart(2, "0")}:${String(date.getMinutes()).padStart(2, "0")}`;
}

export function formatDateTime(ms: number | null | undefined): string {
  if (!ms) return "—";
  const date = new Date(ms);
  return `${MONTHS[date.getMonth()]} ${date.getDate()}, ${date.getFullYear()} · ${formatTime(ms)}`;
}

export function formatShortDate(ms: number | null | undefined): string {
  if (!ms) return "—";
  const date = new Date(ms);
  const now = new Date();
  if (date.toDateString() === now.toDateString()) return `Today ${formatTime(ms)}`;
  return `${MONTHS[date.getMonth()]} ${date.getDate()}`;
}

export function relativeTime(ms: number | null | undefined): string {
  if (!ms) return "never";
  const diff = Date.now() - ms;
  if (diff < 45_000) return "just now";
  if (diff < 3_600_000) return `${Math.round(diff / 60_000)}m ago`;
  if (diff < 86_400_000) return `${Math.round(diff / 3_600_000)}h ago`;
  if (diff < 7 * 86_400_000) return `${Math.round(diff / 86_400_000)}d ago`;
  return formatShortDate(ms);
}

export function shortHash(hash: string | null | undefined): string {
  if (!hash) return "—";
  return hash.replace(/^c_/, "").slice(0, 8);
}

export function truncate(value: string, length: number): string {
  const normalized = value.replace(/\s+/g, " ").trim();
  if (normalized.length <= length) return normalized;
  return `${normalized.slice(0, Math.max(0, length - 1)).trimEnd()}…`;
}

export function fileName(value: string): string {
  const parts = value.split(/[\\/]/).filter(Boolean);
  return parts[parts.length - 1] ?? value;
}

export function parentFolder(value: string): string {
  const normalized = value.replace(/[\\/]+$/, "");
  const parts = normalized.split(/[\\/]/);
  parts.pop();
  return parts.join("\\") || value;
}

export function modelLabel(value: Json | null | undefined): string {
  if (!value || typeof value !== "object" || Array.isArray(value)) return "no model";
  const model = value as Record<string, Json>;
  const id = model.id ?? model.modelID;
  const provider = model.providerID;
  if (typeof id === "string" && typeof provider === "string") return `${provider}/${id}`;
  if (typeof id === "string") return id;
  return "custom model";
}

export function prettyJson(value: unknown): string {
  try {
    return JSON.stringify(value, null, 2);
  } catch {
    return String(value);
  }
}

export function sameJson(a: unknown, b: unknown): boolean {
  return stable(a) === stable(b);
}

function stable(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(stable).join(",")}]`;
  const record = value as Record<string, unknown>;
  return `{${Object.keys(record)
    .filter((key) => record[key] !== undefined)
    .sort()
    .map((key) => `${JSON.stringify(key)}:${stable(record[key])}`)
    .join(",")}}`;
}

export function summarizeValue(value: unknown, max = 80): string {
  if (value === null || value === undefined) return "empty";
  if (typeof value === "string") return value.trim() ? truncate(value, max) : "empty";
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  return truncate(prettyJson(value), max);
}

export function plural(count: number, word: string): string {
  return `${formatCount(count)} ${word}${count === 1 ? "" : "s"}`;
}

export function pathTail(value: string, segments = 2): string {
  const parts = value.split(/[\\/]/).filter(Boolean);
  return parts.slice(-segments).join("\\");
}

/**
 * OpenCode often stores a project worktree without a display name, so the raw
 * value in a session row is a full path. The folder is the scannable part; the
 * full path stays available as a tooltip.
 */
export function projectLabel(
  name: string | null | undefined,
  worktree: string | null | undefined,
): string {
  const trimmed = name?.trim();
  if (trimmed) return trimmed;
  if (!worktree) return "Unknown project";
  return fileName(worktree) || worktree;
}
