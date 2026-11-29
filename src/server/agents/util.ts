import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

export function sha256(data: string | Buffer): string {
  return crypto.createHash("sha256").update(data).digest("hex");
}

export function shortHash(hash: string): string {
  return hash.slice(0, 12);
}

export function readText(file: string): string {
  return fs.readFileSync(file, "utf8");
}

/** Write through a sibling temp file, flush it, then rename atomically. */
export function atomicWrite(file: string, data: string | Buffer): void {
  const tmp = path.join(path.dirname(file), `.${path.basename(file)}.recast-${process.pid}-${Date.now()}.tmp`);
  const fd = fs.openSync(tmp, "w");
  try {
    fs.writeFileSync(fd, data);
    fs.fsyncSync(fd);
  } finally {
    fs.closeSync(fd);
  }
  try {
    fs.renameSync(tmp, file);
  } catch (error) {
    try { fs.rmSync(tmp, { force: true }); } catch { /* best effort */ }
    throw error;
  }
}

export function bytesAt(file: string): number {
  try { return fs.statSync(file).size; } catch { return 0; }
}

export function mtimeAt(file: string): number {
  try { return fs.statSync(file).mtimeMs; } catch { return 0; }
}

export function relativeToHome(file: string): string {
  return file;
}

export function clampText(value: string, max: number): string {
  const clean = value.replace(/\s+/g, " ").trim();
  return clean.length > max ? `${clean.slice(0, max - 1).trimEnd()}…` : clean;
}

export function numberOrNull(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

export function stringOrNull(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value : null;
}
