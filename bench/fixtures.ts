import Database from "better-sqlite3";
import fs from "node:fs";
import path from "node:path";

/**
 * Builds a large, structurally faithful OpenCode database for performance
 * measurements. The defaults model the shape of a real 100 MB+ opencode.db:
 * one very long session, many ordinary sessions, three parts per message, and
 * JSON payloads in the kilobyte range.
 *
 * This file is benchmark-only and never ships in the web bundle.
 */
export interface BenchDbOptions {
  sessions?: number;
  messages?: number;
  bigSessionMessages?: number;
  partsPerMessage?: number;
  payloadBytes?: number;
}

export interface BenchDbResult {
  dbPath: string;
  bigSessionId: string;
  sessions: number;
  messages: number;
  parts: number;
  bytes: number;
}

export function createBenchDb(file: string, options: BenchDbOptions = {}): BenchDbResult {
  const sessions = options.sessions ?? 120;
  const messages = options.messages ?? 24_000;
  const bigSessionMessages = options.bigSessionMessages ?? 12_000;
  const partsPerMessage = options.partsPerMessage ?? 3;
  const payloadBytes = options.payloadBytes ?? 1_200;

  fs.mkdirSync(path.dirname(file), { recursive: true });
  if (fs.existsSync(file)) fs.rmSync(file, { force: true });
  for (const suffix of ["-wal", "-shm"]) {
    try { fs.rmSync(`${file}${suffix}`, { force: true }); } catch { /* ignore */ }
  }

  const db = new Database(file);
  db.pragma("journal_mode = WAL");
  db.pragma("synchronous = NORMAL");
  db.exec(`
    CREATE TABLE project (
      id TEXT PRIMARY KEY, worktree TEXT NOT NULL, vcs TEXT, name TEXT,
      icon_url TEXT, icon_url_override TEXT, icon_color TEXT,
      time_created INTEGER NOT NULL, time_updated INTEGER NOT NULL,
      time_initialized INTEGER, time_active INTEGER DEFAULT 0 NOT NULL,
      time_archived INTEGER, sandboxes TEXT NOT NULL, commands TEXT
    );
    CREATE TABLE project_directory (
      project_id TEXT NOT NULL, directory TEXT NOT NULL, type TEXT, strategy TEXT,
      time_created INTEGER NOT NULL,
      CONSTRAINT project_directory_pk PRIMARY KEY(project_id, directory)
    );
    CREATE TABLE session_v2 (
      id TEXT PRIMARY KEY, project_id TEXT NOT NULL, workspace_id TEXT, parent_id TEXT,
      fork_session_id TEXT, fork_boundary TEXT, slug TEXT NOT NULL, directory TEXT NOT NULL,
      path TEXT, title TEXT, version TEXT NOT NULL, share_url TEXT,
      summary_additions INTEGER, summary_deletions INTEGER, summary_files INTEGER,
      summary_diffs TEXT, metadata TEXT, cost REAL DEFAULT 0 NOT NULL,
      tokens_input INTEGER DEFAULT 0 NOT NULL, tokens_output INTEGER DEFAULT 0 NOT NULL,
      tokens_reasoning INTEGER DEFAULT 0 NOT NULL, tokens_cache_read INTEGER DEFAULT 0 NOT NULL,
      tokens_cache_write INTEGER DEFAULT 0 NOT NULL, revert TEXT, permission TEXT,
      agent TEXT, model TEXT, time_created INTEGER NOT NULL, time_updated INTEGER NOT NULL,
      time_busy INTEGER, time_idle INTEGER, time_viewed INTEGER, idle_outcome TEXT,
      time_compacting INTEGER, time_archived INTEGER, time_suspended INTEGER,
      resume_attempts INTEGER DEFAULT 0 NOT NULL
    );
    CREATE TABLE session_message (
      id TEXT PRIMARY KEY, session_id TEXT NOT NULL, type TEXT NOT NULL, seq INTEGER NOT NULL,
      time_created INTEGER NOT NULL, time_updated INTEGER NOT NULL, data TEXT NOT NULL
    );
    CREATE UNIQUE INDEX session_message_session_seq_idx ON session_message(session_id, seq);
    CREATE TABLE session_part (
      message_id TEXT NOT NULL, session_id TEXT NOT NULL, ordinal INTEGER NOT NULL,
      type TEXT NOT NULL, call_id TEXT, time_created INTEGER NOT NULL,
      time_updated INTEGER NOT NULL, data TEXT NOT NULL,
      CONSTRAINT session_part_pk PRIMARY KEY(message_id, ordinal)
    );
    CREATE TABLE instruction_entry (
      session_id TEXT NOT NULL, key TEXT NOT NULL, value TEXT,
      removed INTEGER DEFAULT 0 NOT NULL, time_created INTEGER NOT NULL,
      time_updated INTEGER NOT NULL,
      CONSTRAINT instruction_entry_pk PRIMARY KEY(session_id, key)
    );
    CREATE TABLE instruction_state (
      session_id TEXT PRIMARY KEY, epoch_start INTEGER NOT NULL, through_seq INTEGER NOT NULL,
      initial_values TEXT NOT NULL, current_values TEXT NOT NULL
    );
  `);

  const base = Date.UTC(2025, 0, 1, 0, 0, 0);
  const model = JSON.stringify({ id: "gpt-5.2", providerID: "opencode" });
  const sandboxes = JSON.stringify({ enabled: false });

  const project = "prj_bench_main";
  db.prepare(
    `INSERT INTO project (id, worktree, vcs, name, icon_color, time_created, time_updated, time_active, sandboxes, commands)
     VALUES (?, ?, 'git', ?, '#2f5d50', ?, ?, ?, ?, '{}')`,
  ).run(project, "C:\\Projects\\bench\\large-repo", "Benchmark project", base, base, base, sandboxes);

  const directoryInsert = db.prepare(
    "INSERT INTO project_directory (project_id, directory, type, strategy, time_created) VALUES (?, ?, 'worktree', 'git', ?)",
  );
  for (let index = 0; index < 40; index += 1) {
    directoryInsert.run(project, `C:\\Projects\\bench\\large-repo\\packages\\pkg-${index}`, base + index);
  }

  const messageInsert = db.prepare(
    `INSERT INTO session_message (id, session_id, type, seq, time_created, time_updated, data)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
  );
  const partInsert = db.prepare(
    "INSERT INTO session_part (message_id, session_id, ordinal, type, call_id, time_created, time_updated, data) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
  );
  const sessionInsert = db.prepare(
    `INSERT INTO session_v2
      (id, project_id, slug, directory, title, version, metadata, cost, tokens_input,
       tokens_output, tokens_reasoning, tokens_cache_read, tokens_cache_write, permission,
       agent, model, time_created, time_updated, time_busy, time_idle, time_suspended, resume_attempts)
     VALUES
      (?, ?, ?, ?, ?, '2.4.2', ?, ?, ?, ?, ?, ?, 0, NULL, 'build', ?, ?, ?, NULL, ?, ?, 0)`,
  );

  const bigSessionId = "ses_benchBigSession00000000000";
  sessionInsert.run(
    bigSessionId, project, "benchmark-long-session", "C:\\Projects\\bench\\large-repo",
    "Benchmark: a very long session with 12k messages", JSON.stringify({ origin: "bench" }),
    12.34, 900_000, 120_000, 20_000, 400_000, 0, model, base, base + 1_000_000, base + 1_000_000,
  );
  db.prepare(
    "INSERT INTO instruction_entry (session_id, key, value, removed, time_created, time_updated) VALUES (?, ?, ?, 0, ?, ?)",
  ).run(bigSessionId, "core/project-guidance", JSON.stringify({ tone: "direct", maxWords: 300 }), base, base);
  db.prepare(
    "INSERT INTO instruction_state (session_id, epoch_start, through_seq, initial_values, current_values) VALUES (?, 1, 20000, ?, ?)",
  ).run(bigSessionId, JSON.stringify({ "core/project-guidance": "a" }), JSON.stringify({ "core/project-guidance": "b" }));

  const otherSessions = Math.max(1, sessions - 1);
  const otherMessages = Math.max(0, messages - bigSessionMessages);
  const perOther = Math.floor(otherMessages / otherSessions);
  const sessionIds: string[] = [bigSessionId];
  for (let index = 0; index < otherSessions; index += 1) {
    const id = `ses_benchSession${String(index).padStart(5, "0")}`;
    sessionIds.push(id);
    sessionInsert.run(
      id, project, `benchmark-session-${index}`, "C:\\Projects\\bench\\large-repo",
      `Benchmark session ${index}`, JSON.stringify({ origin: "bench" }),
      0.25, 20_000, 4_000, 1_000, 8_000, 0, model, base + index, base + index + 100_000, base + index + 100_000,
    );
  }

  const filler = "lorem ipsum dolor sit amet consectetur adipiscing elit sed do eiusmod tempor incididunt ut labore et dolore magna aliqua ";
  const makeText = (seed: number): string => {
    if (payloadBytes <= 0) return "";
    const repeated = filler.repeat(Math.ceil(payloadBytes / filler.length) + 1);
    return repeated.slice(0, Math.max(1, payloadBytes)) + `#${seed}`;
  };

  db.exec("BEGIN");
  let totalMessages = 0;
  let totalParts = 0;
  const writeSessionMessages = (sessionId: string, count: number, startSeq: number): void => {
    for (let index = 0; index < count; index += 1) {
      const seq = startSeq + index;
      const at = base + seq;
      const id = `msg_${sessionId.slice(4)}_${String(seq).padStart(8, "0")}`;
      const text = makeText(seq);
      messageInsert.run(
        id,
        sessionId,
        "assistant",
        seq,
        at,
        at + 10,
        JSON.stringify({
          time: { created: at, completed: at + 10 },
          agent: "build",
          model: { id: "gpt-5.2", providerID: "opencode" },
          content: [],
          finish: "stop",
          cost: 0.001,
          tokens: { input: 100, output: 50, reasoning: 0, cache: { read: 10, write: 0 } },
        }),
      );
      totalMessages += 1;
      for (let ordinal = 0; ordinal < partsPerMessage; ordinal += 1) {
        partInsert.run(
          id,
          sessionId,
          ordinal,
          ordinal === 0 ? "text" : ordinal === 1 ? "reasoning" : "tool",
          ordinal === 2 ? `call_${seq}` : null,
          at,
          at + 5,
          ordinal === 2
            ? JSON.stringify({ type: "tool", id: `call_${seq}`, name: "read", state: { status: "completed", input: { filePath: `src/file-${seq}.ts` }, content: [{ type: "text", text: text.slice(0, 600) }] } })
            : JSON.stringify({ type: ordinal === 0 ? "text" : "reasoning", text }),
        );
        totalParts += 1;
      }
    }
  };

  writeSessionMessages(bigSessionId, bigSessionMessages, 1);
  for (let index = 0; index < otherSessions; index += 1) {
    writeSessionMessages(sessionIds[index + 1]!, perOther, 1);
  }
  db.exec("COMMIT");

  const partCount = (db.prepare("SELECT COUNT(*) AS c FROM session_part").get() as { c: number }).c;
  const messageCount = (db.prepare("SELECT COUNT(*) AS c FROM session_message").get() as { c: number }).c;
  db.pragma("wal_checkpoint(TRUNCATE)");
  db.close();

  return {
    dbPath: file,
    bigSessionId,
    sessions: sessionIds.length,
    messages: messageCount || totalMessages,
    parts: partCount || totalParts,
    bytes: fs.statSync(file).size,
  };
}

if (import.meta.url === `file://${process.argv[1]?.replace(/\\/g, "/")}`) {
  const target = process.argv[2] ?? path.join(process.env.TEMP ?? ".", "recast-bench", "opencode.db");
  const result = createBenchDb(target);
  console.log(JSON.stringify(result, null, 2));
}
