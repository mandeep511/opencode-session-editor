import Database from "better-sqlite3";
import fs from "node:fs";
import path from "node:path";

/**
 * Builds a small but structurally faithful OpenCode database for tests and for
 * trying Recast without touching a real install. Kept in sync with the schema
 * notes in docs/opencode-db-map.md.
 */
export function createDemoDb(file: string): void {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  if (fs.existsSync(file)) fs.rmSync(file, { force: true });
  for (const suffix of ["-wal", "-shm"]) {
    try { fs.rmSync(`${file}${suffix}`, { force: true }); } catch { /* ignore */ }
  }
  const db = new Database(file);
  db.pragma("journal_mode = WAL");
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

  const base = Date.UTC(2026, 0, 12, 9, 30, 0);
  const projectA = "prj_demo_release";
  const projectB = "prj_demo_platform";
  db.prepare(
    `INSERT INTO project (id, worktree, vcs, name, icon_color, time_created, time_updated, time_active, sandboxes)
     VALUES (?, ?, 'git', ?, '#2f5d50', ?, ?, ?, '{}')`,
  ).run(projectA, "C:\\Projects\\demo\\release-notes", "Release notes", base, base + 86_400_000, base + 86_400_000);
  db.prepare(
    `INSERT INTO project (id, worktree, vcs, name, icon_color, time_created, time_updated, time_active, sandboxes)
     VALUES (?, ?, 'git', ?, '#7a5a2a', ?, ?, ?, '{}')`,
  ).run(projectB, "C:\\Projects\\demo\\platform", "Platform", base - 86_400_000, base + 3_600_000, base + 3_600_000);
  db.prepare(
    `INSERT INTO project_directory (project_id, directory, type, strategy, time_created)
     VALUES (?, ?, 'worktree', 'git', ?)`,
  ).run(projectA, "C:\\Projects\\demo\\release-notes", base);

  const insertSession = db.prepare(
    `INSERT INTO session_v2
      (id, project_id, slug, directory, title, version, metadata, cost, tokens_input,
       tokens_output, tokens_reasoning, tokens_cache_read, tokens_cache_write, permission,
       agent, model, time_created, time_updated, time_busy, time_idle, time_suspended, resume_attempts)
     VALUES
      (@id, @project_id, @slug, @directory, @title, '2.4.2', @metadata, @cost, @tokens_input,
       @tokens_output, @tokens_reasoning, @tokens_cache_read, 0, @permission,
       'build', @model, @time_created, @time_updated, NULL, @time_updated, @time_updated, 0)`,
  );
  const model = JSON.stringify({ id: "gpt-5.2", providerID: "opencode", variant: "high" });
  const permission = JSON.stringify([{ action: "shell", resource: "*", effect: "allow" }]);

  insertSession.run({
    id: "ses_demoRelease01", project_id: projectA, slug: "tidy-release",
    directory: "C:\\Projects\\demo\\release-notes", title: "Rewrite the 2.4 release notes",
    metadata: JSON.stringify({ origin: "demo" }), cost: 0.084, tokens_input: 4210,
    tokens_output: 890, tokens_reasoning: 120, tokens_cache_read: 2200,
    permission, model, time_created: base, time_updated: base + 1_500_000,
  });
  insertSession.run({
    id: "ses_demoTest02", project_id: projectB, slug: "flaky-db-test",
    directory: "C:\\Projects\\demo\\platform", title: "Investigate the flaky database test",
    metadata: null, cost: 0.031, tokens_input: 2100, tokens_output: 410,
    tokens_reasoning: 80, tokens_cache_read: 900,
    permission: null, model, time_created: base + 3_600_000, time_updated: base + 4_200_000,
  });
  insertSession.run({
    id: "ses_demoChild03", project_id: projectA, slug: "child-exploration",
    directory: "C:\\Projects\\demo\\release-notes", title: "Subagent: scan changelog",
    metadata: null, cost: 0.004, tokens_input: 300, tokens_output: 90,
    tokens_reasoning: 0, tokens_cache_read: 0,
    permission: null, model, time_created: base + 600_000, time_updated: base + 700_000,
  });
  db.prepare("UPDATE session_v2 SET parent_id = ? WHERE id = ?").run("ses_demoRelease01", "ses_demoChild03");

  const insertMessage = db.prepare(
    `INSERT INTO session_message (id, session_id, type, seq, time_created, time_updated, data)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
  );
  const insertPart = db.prepare(
    `INSERT INTO session_part (message_id, session_id, ordinal, type, call_id, time_created, time_updated, data)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
  );

  const userText =
    "Rewrite the 2.4 release notes so the safety work leads. Keep it under 300 words. Mention the new recovery journal and the snapshot retention.";
  insertMessage.run(
    "msg_demo_u1", "ses_demoRelease01", "user", 5, base + 1000, base + 1000,
    JSON.stringify({
      metadata: { displayText: userText, comments: [], attachments: [], agent: "build", model: { modelID: "gpt-5.2", providerID: "opencode" } },
      time: { created: base + 1000 },
      text: userText,
      files: [],
      agents: [],
    }),
  );

  insertMessage.run(
    "msg_demo_a1", "ses_demoRelease01", "assistant", 8, base + 2000, base + 6000,
    JSON.stringify({
      time: { created: base + 2000, firstToken: base + 2500, completed: base + 6000 },
      agent: "build", model: { id: "gpt-5.2", providerID: "opencode", variant: "high" },
      content: [], finish: "tool-calls", rawFinish: "tool_calls", cost: 0.012,
      tokens: { input: 1200, output: 180, reasoning: 40, cache: { read: 500, write: 0 } },
    }),
  );
  insertPart.run(
    "msg_demo_a1", "ses_demoRelease01", 0, "reasoning", null, base + 2100, base + 3000,
    JSON.stringify({ type: "reasoning", text: "The user wants safety to lead. I should read the changelog before rewriting.", time: { created: base + 2100, completed: base + 3000 } }),
  );
  insertPart.run(
    "msg_demo_a1", "ses_demoRelease01", 1, "text", null, base + 3100, base + 3200,
    JSON.stringify({ type: "text", text: "I'll read the changelog first so the notes match what actually shipped." }),
  );
  insertPart.run(
    "msg_demo_a1", "ses_demoRelease01", 2, "tool", "call_demo_read", base + 3300, base + 5000,
    JSON.stringify({
      type: "tool", id: "call_demo_read", name: "read",
      executed: false,
      state: {
        status: "completed",
        input: { filePath: "C:\\Projects\\demo\\release-notes\\CHANGELOG.md" },
        content: [{ type: "text", text: "## 2.4\n- Recovery journal for interrupted writes.\n- Snapshot retention." }],
        metadata: { status: "completed", truncated: false },
      },
      time: { created: base + 3300, ran: base + 4000, completed: base + 5000 },
    }),
  );

  insertMessage.run(
    "msg_demo_a2", "ses_demoRelease01", "assistant", 22, base + 7000, base + 9000,
    JSON.stringify({
      time: { created: base + 7000, completed: base + 9000 },
      agent: "build", model: { id: "gpt-5.2", providerID: "opencode" },
      content: [], finish: "stop", cost: 0.01,
      tokens: { input: 600, output: 320, reasoning: 0, cache: { read: 900, write: 0 } },
    }),
  );
  insertPart.run(
    "msg_demo_a2", "ses_demoRelease01", 0, "text", null, base + 7100, base + 8900,
    JSON.stringify({
      type: "text",
      text: "## 2.4 — safer history\n\nThis release makes recovery the headline.\n\n- Writes are journaled, so an interrupted swap can be repaired on the next launch.\n- Snapshots are retained on a rolling schedule.\n\nNothing else in the release changes how sessions are stored.",
    }),
  );

  insertMessage.run(
    "msg_demo_u2", "ses_demoRelease01", "user", 30, base + 9000, base + 9000,
    JSON.stringify({ metadata: { displayText: "Good. Add one sentence about the editor." }, time: { created: base + 9000 }, text: "Good. Add one sentence about the editor.", files: [], agents: [] }),
  );

  const testUser = "The database test fails about one run in five. Find out why and fix it without loosening the assertion.";
  insertMessage.run(
    "msg_demo_t1", "ses_demoTest02", "user", 2, base + 3_601_000, base + 3_601_000,
    JSON.stringify({ metadata: { displayText: testUser }, time: { created: base + 3_601_000 }, text: testUser, files: [], agents: [] }),
  );
  insertMessage.run(
    "msg_demo_t2", "ses_demoTest02", "assistant", 4, base + 3_602_000, base + 3_610_000,
    JSON.stringify({
      time: { created: base + 3_602_000, completed: base + 3_610_000 },
      agent: "build", model: { id: "gpt-5.2", providerID: "opencode" },
      content: [], finish: "stop", cost: 0.02,
      tokens: { input: 900, output: 220, reasoning: 30, cache: { read: 120, write: 0 } },
    }),
  );
  insertPart.run(
    "msg_demo_t2", "ses_demoTest02", 0, "text", null, base + 3_603_000, base + 3_609_000,
    JSON.stringify({ type: "text", text: "The test shares one temporary directory between parallel cases. I'll give each case its own folder and assert the file count inside that folder." }),
  );

  insertMessage.run(
    "msg_demo_t3", "ses_demoTest02", "compaction", 6, base + 3_700_000, base + 3_700_000,
    JSON.stringify({
      metadata: { keepID: "msg_demo_t2" },
      time: { created: base + 3_700_000 },
      status: "completed", reason: "auto",
      model: { id: "gpt-5.2", providerID: "opencode" },
      summary: "## Objective\n- Fix a flaky database test.\n\n## Decisions\n- Isolate temp directories per case.",
      cost: 0, tokens: { input: 120, output: 40, reasoning: 0, cache: { read: 0, write: 0 } },
    }),
  );
  insertMessage.run(
    "msg_demo_t4", "ses_demoTest02", "synthetic", 8, base + 4_000_000, base + 4_000_000,
    JSON.stringify({ metadata: { source: "shell", state: "completed", exit: 0 }, time: { created: base + 4_000_000 }, text: "<shell exit=\"0\">ok</shell>", description: "npm test" }),
  );

  insertMessage.run(
    "msg_demo_c1", "ses_demoChild03", "user", 1, base + 600_000, base + 600_000,
    JSON.stringify({ metadata: { displayText: "Scan the changelog for safety mentions." }, time: { created: base + 600_000 }, text: "Scan the changelog for safety mentions.", files: [], agents: [] }),
  );

  db.prepare(
    `INSERT INTO instruction_entry (session_id, key, value, removed, time_created, time_updated)
     VALUES (?, ?, ?, 0, ?, ?)`,
  ).run("ses_demoRelease01", "core/project-guidance", JSON.stringify({ tone: "direct", maxWords: 300 }), base, base + 1000);
  db.prepare(
    `INSERT INTO instruction_state (session_id, epoch_start, through_seq, initial_values, current_values)
     VALUES (?, 5, 30, ?, ?)`,
  ).run(
    "ses_demoRelease01",
    JSON.stringify({ "core/project-guidance": "demo-hash-a" }),
    JSON.stringify({ "core/project-guidance": "demo-hash-b" }),
  );

  db.close();
}

if (import.meta.url === `file://${process.argv[1]?.replace(/\\/g, "/")}`) {
  const target = process.argv[2] ?? path.join(process.env.TEMP ?? ".", "recast-demo", "opencode.db");
  createDemoDb(target);
  console.log(`Demo database written to ${target}`);
}
