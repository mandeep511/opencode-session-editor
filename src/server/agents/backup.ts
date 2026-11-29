import fs from "node:fs";
import path from "node:path";
import Database from "better-sqlite3";
import type { AgentBackup, AgentId } from "../../shared/agents";

interface ManifestEntry {
  source: string;
  name: string;
  bytes: number;
}

interface Manifest {
  agent: AgentId;
  session_id: string | null;
  reason: string;
  created_at: number;
  files: ManifestEntry[];
}

function stamp(now: number): string {
  const date = new Date(now);
  const pad = (value: number): string => String(value).padStart(2, "0");
  return `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}-${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}-${String(date.getMilliseconds()).padStart(3, "0")}`;
}

function safeSegment(value: string): string {
  return value.replace(/[^a-zA-Z0-9._-]+/g, "_").slice(0, 120) || "session";
}

export function agentBackupsDir(backupsRoot: string): string {
  return path.join(backupsRoot, "agents");
}

export function createFileBackup(input: {
  backupsRoot: string;
  agent: AgentId;
  sessionId: string | null;
  reason: string;
  files: { source: string; name: string; prepare?: (target: string) => void }[];
}): AgentBackup {
  const now = Date.now();
  const dir = path.join(
    agentBackupsDir(input.backupsRoot),
    input.agent,
    safeSegment(input.sessionId ?? "library"),
    `${stamp(now)}-${safeSegment(input.reason)}`,
  );
  fs.mkdirSync(dir, { recursive: true });
  const manifest: Manifest = {
    agent: input.agent,
    session_id: input.sessionId,
    reason: input.reason,
    created_at: now,
    files: [],
  };
  let size = 0;
  for (const file of input.files) {
    if (!file.prepare && !fs.existsSync(file.source)) continue;
    const target = path.join(dir, safeSegment(file.name));
    if (file.prepare) file.prepare(target);
    else fs.copyFileSync(file.source, target);
    // A backup that is not flushed is not a backup.
    const fd = fs.openSync(target, "r+");
    try { fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
    const bytes = fs.statSync(target).size;
    size += bytes;
    manifest.files.push({ source: file.source, name: path.basename(target), bytes });
  }
  fs.writeFileSync(path.join(dir, "manifest.json"), `${JSON.stringify(manifest, null, 2)}\n`, "utf8");
  const id = path.relative(agentBackupsDir(input.backupsRoot), dir).split(path.sep).join("/");
  return {
    id,
    agent: input.agent,
    session_id: input.sessionId,
    path: dir,
    size: size + Buffer.byteLength(JSON.stringify(manifest)),
    created_at: now,
    reason: input.reason,
    integrity: "ok",
  };
}

export function readManifest(backupsRoot: string, id: string): { dir: string; manifest: Manifest } | null {
  const root = path.resolve(agentBackupsDir(backupsRoot));
  const dir = path.resolve(root, id);
  if (!dir.startsWith(`${root}${path.sep}`)) return null;
  try {
    const manifest = JSON.parse(fs.readFileSync(path.join(dir, "manifest.json"), "utf8")) as Manifest;
    if (!manifest || !Array.isArray(manifest.files)) return null;
    return { dir, manifest };
  } catch {
    return null;
  }
}

export function listAgentBackups(backupsRoot: string, agent?: AgentId, sessionId?: string): AgentBackup[] {
  const root = agentBackupsDir(backupsRoot);
  const out: AgentBackup[] = [];
  let agentDirs: string[] = [];
  try {
    agentDirs = fs.readdirSync(root);
  } catch {
    return out;
  }
  for (const agentName of agentDirs) {
    if (agent && agentName !== agent) continue;
    const agentDir = path.join(root, agentName);
    let sessionDirs: string[] = [];
    try { sessionDirs = fs.readdirSync(agentDir); } catch { continue; }
    for (const session of sessionDirs) {
      if (sessionId && session !== safeSegment(sessionId)) continue;
      const sessionDir = path.join(agentDir, session);
      let runs: string[] = [];
      try { runs = fs.readdirSync(sessionDir); } catch { continue; }
      for (const run of runs) {
        const dir = path.join(sessionDir, run);
        let manifest: Manifest;
        try {
          manifest = JSON.parse(fs.readFileSync(path.join(dir, "manifest.json"), "utf8")) as Manifest;
        } catch {
          continue;
        }
        let size = 0;
        for (const file of manifest.files) {
          try { size += fs.statSync(path.join(dir, file.name)).size; } catch { /* missing */ }
        }
        out.push({
          id: path.relative(root, dir).split(path.sep).join("/"),
          agent: manifest.agent,
          session_id: manifest.session_id,
          path: dir,
          size,
          created_at: manifest.created_at,
          reason: manifest.reason,
          integrity: "ok",
        });
      }
    }
  }
  return out.sort((a, b) => b.created_at - a.created_at);
}

export function pruneAgentBackups(backupsRoot: string, agent: AgentId, sessionId: string, keep = 8): void {
  const backups = listAgentBackups(backupsRoot, agent, sessionId);
  for (const backup of backups.slice(keep)) {
    try { fs.rmSync(backup.path, { recursive: true, force: true }); } catch { /* best effort */ }
  }
}

export async function restoreFileBackup(backupsRoot: string, id: string): Promise<{ restored: AgentBackup; entries: number }> {
  const found = readManifest(backupsRoot, id);
  if (!found) throw new Error("That backup is missing or its manifest cannot be read.");
  for (const file of found.manifest.files) {
    const source = path.join(found.dir, file.name);
    if (!fs.existsSync(source)) throw new Error(`Backup is incomplete: ${file.name} is missing.`);
    fs.mkdirSync(path.dirname(file.source), { recursive: true });
    if (/\.sqlite$/i.test(file.name)) {
      const snapshot = new Database(source, { readonly: true, fileMustExist: true });
      try {
        await snapshot.backup(file.source);
      } finally {
        snapshot.close();
      }
      continue;
    }
    const tmp = `${file.source}.recast-restore-${process.pid}`;
    fs.copyFileSync(source, tmp);
    fs.renameSync(tmp, file.source);
  }
  const root = agentBackupsDir(backupsRoot);
  const dir = found.dir;
  let size = 0;
  for (const file of found.manifest.files) {
    try { size += fs.statSync(path.join(dir, file.name)).size; } catch { /* missing */ }
  }
  return {
    restored: {
      id: path.relative(root, dir).split(path.sep).join("/"),
      agent: found.manifest.agent,
      session_id: found.manifest.session_id,
      path: dir,
      size,
      created_at: found.manifest.created_at,
      reason: found.manifest.reason,
      integrity: "ok",
    },
    entries: found.manifest.files.length,
  };
}
