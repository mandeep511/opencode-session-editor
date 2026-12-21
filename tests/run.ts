import { spawn, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import Database from "better-sqlite3";
import { fileURLToPath } from "node:url";
import { createDemoDb } from "./fixtures";
import { buildRestartScript } from "../src/server/opencode";
import { isLocalOrigin } from "../src/server/api";
import { buildComposedMessage, composeInputFromDraft, newComposeBlock } from "../src/web/compose";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const tempRoot = path.join(os.tmpdir(), `recast-test-${Date.now()}`);
const dbPath = path.join(tempRoot, "opencode.db");
const home = path.join(tempRoot, "recast-home");
const claudeHome = path.join(tempRoot, "claude-home");
const codexHome = path.join(tempRoot, "codex-home");
fs.mkdirSync(tempRoot, { recursive: true });
createDemoDb(dbPath);
createClaudeFixture(claudeHome);
createCodexFixture(codexHome);

function createClaudeFixture(root: string): void {
  const project = path.join(root, "projects", "C--Projects-demo");
  fs.mkdirSync(project, { recursive: true });
  const session = path.join(project, "claude-demo-session.jsonl");
  const records = [
    {
      type: "user",
      uuid: "user-1",
      parentUuid: null,
      sessionId: "claude-demo-session",
      timestamp: "2026-11-01T10:00:00.000Z",
      cwd: "C:\\Projects\\demo",
      version: "2.1.0",
      entrypoint: "cli",
      message: { role: "user", content: [{ type: "text", text: "Hello Claude" }] },
    },
    {
      type: "assistant",
      uuid: "assistant-1",
      parentUuid: "user-1",
      sessionId: "claude-demo-session",
      timestamp: "2026-11-01T10:00:05.000Z",
      cwd: "C:\\Projects\\demo",
      message: {
        model: "claude-test",
        role: "assistant",
        content: [{ type: "text", text: "Hello back" }],
      },
    },
    { type: "custom-title", sessionId: "claude-demo-session", customTitle: "Demo Claude session" },
  ];
  fs.writeFileSync(session, `${records.map((record) => JSON.stringify(record)).join("\n")}\n`, "utf8");
}

function createCodexFixture(root: string): void {
  fs.mkdirSync(path.join(root, "sessions"), { recursive: true });
  const state = new Database(path.join(root, "state_5.sqlite"));
  state.exec(`
    CREATE TABLE threads (
      id TEXT PRIMARY KEY, rollout_path TEXT NOT NULL, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL,
      source TEXT NOT NULL, model_provider TEXT NOT NULL, cwd TEXT NOT NULL, title TEXT NOT NULL,
      truncated TEXT NOT NULL DEFAULT '', tokens_used INTEGER NOT NULL DEFAULT 0, archived INTEGER NOT NULL DEFAULT 0,
      archived_at INTEGER, git_branch TEXT, cli_version TEXT NOT NULL DEFAULT '', first_user_message TEXT NOT NULL DEFAULT '',
      model TEXT, created_at_ms INTEGER, updated_at_ms INTEGER, preview TEXT NOT NULL DEFAULT '', name TEXT,
      is_pinned INTEGER NOT NULL DEFAULT 0, project_id TEXT, originator TEXT, sandbox_policy TEXT NOT NULL DEFAULT '',
      approval_mode TEXT NOT NULL DEFAULT '', agent_nickname TEXT, agent_role TEXT, memory_mode TEXT NOT NULL DEFAULT 'enabled',
      reasoning_effort TEXT, agent_path TEXT, thread_source TEXT
    );
  `);
  state.prepare(
    `INSERT INTO threads (id, rollout_path, created_at, updated_at, source, model_provider, cwd, title, tokens_used,
      archived, cli_version, first_user_message, model, created_at_ms, updated_at_ms, preview, name, sandbox_policy,
      approval_mode, memory_mode, originator)
     VALUES (?, ?, ?, ?, 'cli', 'openai', ?, ?, 10, 0, '0.1.0', 'Hello Codex', 'gpt-test', ?, ?, 'Hello Codex',
      'Demo Codex thread', '{}', 'on-request', 'enabled', 'Codex CLI')`,
  ).run(
    "codex-demo-thread",
    path.join(root, "sessions", "rollout-demo.jsonl"),
    1_790_000_000,
    1_790_000_100,
    "C:\\Projects\\demo",
    "Original Codex prompt",
    1_790_000_000_000,
    1_790_000_100_000,
  );
  state.close();

  const history = new Database(path.join(root, "thread_history_1.sqlite"));
  history.exec(`
    CREATE TABLE thread_items (
      thread_id TEXT NOT NULL, turn_id TEXT NOT NULL, item_id TEXT NOT NULL, rollout_ordinal INTEGER NOT NULL,
      created_at_ms INTEGER NOT NULL, item_json TEXT NOT NULL, item_type TEXT NOT NULL DEFAULT '',
      updated_at_ordinal INTEGER NOT NULL DEFAULT 0, started_at_ms INTEGER, completed_at_ms INTEGER,
      PRIMARY KEY (thread_id, turn_id, item_id)
    );
    CREATE TABLE thread_turns (
      thread_id TEXT NOT NULL, turn_id TEXT NOT NULL, rollout_ordinal INTEGER NOT NULL, status TEXT NOT NULL,
      error_json TEXT, started_at INTEGER, completed_at INTEGER, duration_ms INTEGER, first_user_item_id TEXT,
      final_agent_item_id TEXT, rollout_byte_offset INTEGER, rollout_end_ordinal INTEGER,
      rollout_end_byte_offset INTEGER, root_turn_id TEXT, PRIMARY KEY (thread_id, turn_id)
    );
  `);
  const insert = history.prepare(
    "INSERT INTO thread_items (thread_id, turn_id, item_id, rollout_ordinal, created_at_ms, item_json, item_type, updated_at_ordinal) VALUES (?, 'turn-1', ?, ?, ?, ?, ?, ?)",
  );
  insert.run(
    "codex-demo-thread",
    "item-1",
    1,
    1_790_000_001_000,
    JSON.stringify({ type: "userMessage", id: "item-1", content: [{ type: "text", text: "Hello Codex" }] }),
    "userMessage",
    1,
  );
  insert.run(
    "codex-demo-thread",
    "item-2",
    2,
    1_790_000_002_000,
    JSON.stringify({ type: "agentMessage", id: "item-2", text: "Hello from Codex" }),
    "agentMessage",
    2,
  );
  history.prepare(
    "INSERT INTO thread_turns (thread_id, turn_id, rollout_ordinal, status) VALUES ('codex-demo-thread', 'turn-1', 1, 'completed')",
  ).run();
  history.close();
}

let passed = 0;
const failures: string[] = [];

function check(name: string, condition: unknown, detail?: unknown): void {
  if (condition) {
    passed += 1;
    console.log(`  ok   ${name}`);
  } else {
    failures.push(name);
    console.error(`  FAIL ${name}${detail === undefined ? "" : ` — ${JSON.stringify(detail)}`}`);
  }
}

async function main(): Promise<void> {
  const port = 5300 + Math.floor(Math.random() * 400);
  const child = spawn(
    process.execPath,
    ["--import", "tsx", "src/server/index.ts"],
    {
      cwd: root,
      env: {
        ...process.env,
        NODE_ENV: "test",
        RECAST_IGNORE_OPENCODE: "1",
        RECAST_IGNORE_AGENTS: "1",
        RECAST_DB: dbPath,
        RECAST_HOME: home,
        RECAST_CLAUDE_HOME: claudeHome,
        RECAST_CODEX_HOME: codexHome,
        RECAST_PORT: String(port),
      },
      stdio: ["ignore", "pipe", "pipe"],
    },
  );
  const logs: string[] = [];
  child.stdout?.on("data", (chunk) => logs.push(String(chunk)));
  child.stderr?.on("data", (chunk) => logs.push(String(chunk)));

  try {
    const base = await waitForServer(child, port, logs);
    await runTests(base, child);
  } finally {
    await stop(child);
  }

  console.log("");
  if (failures.length === 0) {
    console.log(`All ${passed} checks passed.`);
    fs.rmSync(tempRoot, { recursive: true, force: true });
  } else {
    console.error(`${failures.length} check(s) failed. Server output:`);
    console.error(logs.join(""));
    console.error(`Test workspace kept at ${tempRoot}`);
    process.exitCode = 1;
  }
}

async function runTests(base: string, child: ChildProcess): Promise<void> {
  const token = (await (await fetch(`${base}/api/token`)).json()).token as string;
  const api = async (route: string, init: RequestInit = {}): Promise<{ status: number; body: any }> => {
    const response = await fetch(`${base}/api${route}`, {
      ...init,
      headers: {
        "content-type": "application/json",
        "x-recast-token": token,
        ...(init.headers ?? {}),
      },
    });
    const text = await response.text();
    return { status: response.status, body: text ? JSON.parse(text) : null };
  };

  // ---- composer builders --------------------------------------------------
  const composeNow = 1_790_000_000_000;
  const composedUser = buildComposedMessage(
    { role: "user", text: "Follow up", blocks: [], assistant: { agent: "", providerID: "", modelID: "", variant: "" } },
    composeNow,
    "key-user",
  );
  check(
    "composer builds a user turn with matching display text",
    composedUser.type === "user" &&
      (composedUser.data as any).text === "Follow up" &&
      (composedUser.data as any).metadata.displayText === "Follow up" &&
      composedUser.parts.length === 0,
    composedUser,
  );
  const thinkingBlock = newComposeBlock("thinking");
  if (thinkingBlock.kind === "thinking") thinkingBlock.text = "Reason first.";
  const replyBlock = newComposeBlock("reply");
  if (replyBlock.kind === "reply") replyBlock.text = "Final answer.";
  const toolBlock = newComposeBlock("tool");
  if (toolBlock.kind === "tool") {
    toolBlock.name = "shell";
    toolBlock.input = { command: "echo hi" };
    toolBlock.output = "hi";
  }
  const composedAssistant = buildComposedMessage(
    {
      role: "assistant",
      text: "",
      blocks: [thinkingBlock, replyBlock, toolBlock],
      assistant: { agent: "build", providerID: "opencode-go", modelID: "test-model", variant: "high" },
    },
    composeNow,
    "key-assistant",
  );
  check(
    "composer builds an ordered assistant turn with parts",
    composedAssistant.type === "assistant" &&
      composedAssistant.parts.map((part) => part.type).join(",") === "reasoning,text,tool" &&
      composedAssistant.parts.every((part, index) => part.ordinal === index) &&
      (composedAssistant.data as any).content?.length === 0 &&
      (composedAssistant.data as any).model?.id === "test-model",
    composedAssistant,
  );
  const composedTool = composedAssistant.parts[2]!;
  const composedToolData = composedTool.data as any;
  check(
    "composer tool part carries call id, input and content",
    composedTool.call_id === composedToolData.id &&
      composedToolData.state.status === "completed" &&
      composedToolData.state.input.command === "echo hi" &&
      composedToolData.state.content[0].text === "hi" &&
      composedToolData.time.completed === composeNow,
    composedTool,
  );
  const roundTripped = composeInputFromDraft(composedAssistant);
  const roundTool = roundTripped.blocks[2];
  check(
    "composer state round-trips a staged assistant draft",
    roundTripped.role === "assistant" &&
      roundTripped.blocks.length === 3 &&
      roundTripped.blocks[0]?.kind === "thinking" &&
      roundTool?.kind === "tool" &&
      roundTool.name === "shell" &&
      roundTool.output === "hi" &&
      roundTripped.assistant.modelID === "test-model",
    roundTripped,
  );
  const restartScript = buildRestartScript("C:\\Program Files\\OpenCode\\opencode-desktop.exe");
  check(
    "restart script handles legacy and Bun desktop names",
    restartScript.includes("'OpenCode', 'opencode-desktop', 'opencode'") &&
      restartScript.includes("'opencode-cli'") &&
      restartScript.includes("Start-Process -FilePath 'C:\\Program Files\\OpenCode\\opencode-desktop.exe'"),
    restartScript,
  );
  check(
    "loopback origins are allowed and LAN origins are off by default",
    isLocalOrigin("http://127.0.0.1:5177") &&
      isLocalOrigin("http://localhost:5173") &&
      !isLocalOrigin("http://192.168.1.10:5173"),
  );
  check(
    "LAN mode allows private origins but still blocks public sites",
    isLocalOrigin("http://192.168.1.10:5173", true) &&
      isLocalOrigin("http://10.0.0.4:5177", true) &&
      isLocalOrigin("http://172.20.160.1:5173", true) &&
      isLocalOrigin("http://100.98.216.101:5177", true) &&
      !isLocalOrigin("https://evil.example", true) &&
      !isLocalOrigin("http://8.8.8.8:5173", true),
  );

  const status = await api("/status");
  check("status is compatible", status.status === 200 && status.body.schema.compatible, status.body);
  check("status reports the demo database", status.body.health.db_exists === true);
  check("status counts main sessions", status.body.health.sessions === 2, status.body.health.sessions);

  const sessions = await api("/sessions?q=");
  check(
    "session list hides subagent sessions",
    sessions.body.sessions.length === 2 && sessions.body.sessions.every((session: any) => session.parent_id === null),
    sessions.body.sessions.map((session: any) => session.id),
  );
  const childSearch = await api("/sessions?q=Subagent");
  check("session search hides subagent sessions", childSearch.body.sessions.length === 0, childSearch.body.sessions);

  let manifest = (await api("/session/ses_demoRelease01")).body;
  check("manifest counts four messages", manifest.counts.messages === 4, manifest.counts.messages);
  check("manifest counts four parts", manifest.counts.parts === 4, manifest.counts);
  check("manifest has a base hash", typeof manifest.base_hash === "string" && manifest.base_hash.length === 64);
  check("manifest instructions include the guidance key", manifest.instructions.entries.length === 1);
  check(
    "parent manifest lists its subagent run",
    manifest.subagents.length === 1 &&
      manifest.subagents[0].id === "ses_demoChild03" &&
      manifest.subagents[0].message_count === 1,
    manifest.subagents,
  );
  check("main session has no parent link", manifest.parent_session === null, manifest.parent_session);

  const page = await api("/session/ses_demoRelease01/messages?offset=0&limit=2");
  check("message page is limited", page.body.messages.length === 2 && page.body.total === 4);
  check("message page includes parts", page.body.messages[1].parts.length === 3, page.body.messages[1].parts.length);

  const located = await api("/session/ses_demoRelease01/locate?message_id=msg_demo_a1");
  check("locate returns the message offset", located.status === 200 && located.body.offset === 1, located.body);
  const missingLocated = await api("/session/ses_demoRelease01/locate?message_id=msg_missing");
  check("locate reports a missing message", missingLocated.status === 404);
  check("manifest no longer ships every message body", manifest.messages === undefined && manifest.counts.messages === 4);

  // The base hash cache must notice a write from another connection, not only
  // Recast's own invalidation. data_version is the cheap guard for that.
  const childManifest = (await api("/session/ses_demoChild03")).body;
  check(
    "subagent manifest links back to its parent",
    childManifest.parent_session?.id === "ses_demoRelease01" && childManifest.parent_session?.title === "Rewrite the 2.4 release notes",
    childManifest.parent_session,
  );
  writeValue("UPDATE session_v2 SET title = ? WHERE id = ?", "Externally edited child", "ses_demoChild03");
  const externalValidate = await api("/validate", {
    method: "POST",
    body: JSON.stringify({
      session_id: "ses_demoChild03",
      base_hash: childManifest.base_hash,
      draft: { session: { title: "Locally staged title" }, messages: [], deleted_message_ids: [] },
    }),
  });
  check("cached hash detects an external write", externalValidate.body.conflict === true, externalValidate.body);
  writeValue("UPDATE session_v2 SET title = ? WHERE id = ?", childManifest.session.title, "ses_demoChild03");

  // ---- activity gate ------------------------------------------------------
  // OpenCode marks a turn with time_busy and clears it with time_idle. A live
  // turn must be visible before the Apply dialog and refused by the server.
  const idleActivity = (await api("/session/ses_demoChild03/activity")).body;
  check("idle session reports idle activity", idleActivity.busy === false, idleActivity);

  const busyAt = Date.now();
  writeValue("UPDATE session_v2 SET time_busy = ?, time_idle = ? WHERE id = ?", busyAt, busyAt - 5_000, "ses_demoChild03");
  const busyActivity = (await api("/session/ses_demoChild03/activity")).body;
  check("busy session reports activity", busyActivity.busy === true && busyActivity.busy_since === busyAt, busyActivity);

  const busyManifest = (await api("/session/ses_demoChild03")).body;
  check("manifest carries the busy marker", busyManifest.busy === true && busyManifest.busy_since === busyAt, busyManifest.busy);
  const busyList = (await api("/sessions?q=")).body.sessions;
  check(
    "session list hides the busy subagent",
    busyList.every((session: any) => session.id !== "ses_demoChild03"),
    busyList.map((session: any) => session.id),
  );
  writeValue("UPDATE session_v2 SET time_busy = ?, time_idle = ? WHERE id = ?", busyAt, busyAt - 5_000, "ses_demoTest02");
  const busyRootList = (await api("/sessions?q=")).body.sessions;
  check(
    "session list marks a busy main chat",
    busyRootList.find((session: any) => session.id === "ses_demoTest02")?.busy === true,
    busyRootList,
  );
  writeValue("UPDATE session_v2 SET time_busy = NULL WHERE id = ?", "ses_demoTest02");

  const busyTitleDraft = {
    session: { title: "Busy override title" },
    messages: [],
    deleted_message_ids: [],
  };
  const refused = await api("/apply", {
    method: "POST",
    body: JSON.stringify({
      session_id: "ses_demoChild03",
      base_hash: busyManifest.base_hash,
      message: "Should be refused",
      branch: "main",
      draft: busyTitleDraft,
      options: { allow_warnings: true },
    }),
  });
  const refusedJob = refused.status === 202 ? await pollJob(api, refused.body.job_id) : refused;
  check(
    "apply is refused while the session is busy",
    refusedJob.state === "error" && refusedJob.error?.code === "SESSION_BUSY",
    refusedJob,
  );

  const overrideApply = await applyJob(api, {
    session_id: "ses_demoChild03",
    base_hash: busyManifest.base_hash,
    message: "Deliberate write during a busy marker",
    branch: "main",
    draft: busyTitleDraft,
    options: { allow_warnings: true, allow_busy: true },
  });
  check("explicit busy override writes", overrideApply.commit?.id?.startsWith("c_"), overrideApply);
  check(
    "busy override changed the title",
    readValue("SELECT title FROM session_v2 WHERE id = ?", "ses_demoChild03") === "Busy override title",
  );

  writeValue("UPDATE session_v2 SET time_idle = ? WHERE id = ?", Date.now() + 1_000, "ses_demoChild03");
  check(
    "activity returns to idle",
    (await api("/session/ses_demoChild03/activity")).body.busy === false,
  );

  // A project-level edit touches every session, so a busy sibling deserves a
  // warning even when the edited session itself is idle.
  writeValue("UPDATE session_v2 SET time_busy = ?, time_idle = ? WHERE id = ?", Date.now(), Date.now() - 5_000, "ses_demoRelease01");
  const siblingManifest = (await api("/session/ses_demoChild03")).body;
  const projectValidate = await api("/validate", {
    method: "POST",
    body: JSON.stringify({
      session_id: "ses_demoChild03",
      base_hash: siblingManifest.base_hash,
      draft: { session: {}, project: { name: "Release notes (edited)" }, messages: [], deleted_message_ids: [] },
    }),
  });
  check(
    "project edit warns about a busy sibling",
    projectValidate.body.issues.some((issue: any) => issue.id === "project.busy" && issue.severity === "warning"),
    projectValidate.body.issues,
  );
  check(
    "project activity counts the busy sibling",
    (await api("/session/ses_demoChild03/activity")).body.other_busy_in_project === 1,
  );
  writeValue("UPDATE session_v2 SET time_idle = ? WHERE id = ?", Date.now() + 1_000, "ses_demoRelease01");
  // The busy markers are part of the session hash, so refresh the reference
  // manifest after clearing them.
  manifest = (await api("/session/ses_demoRelease01")).body;
  check("cleared busy marker is reflected in the manifest", manifest.busy === false, manifest.busy);

  const badValidate = await api("/validate", {
    method: "POST",
    body: JSON.stringify({
      session_id: "ses_demoRelease01",
      base_hash: manifest.base_hash,
      draft: { session: { slug: "Bad Slug!" }, messages: [], deleted_message_ids: [] },
    }),
  });
  check("invalid slug blocks validation", badValidate.body.ok === false);
  check(
    "invalid slug issue is reported",
    badValidate.body.issues.some((issue: any) => issue.path === "session.slug" && issue.severity === "error"),
  );

  const titleDraft = {
    session: { title: "Rewrite the 2.4 release notes (edited)" },
    messages: [],
    deleted_message_ids: [],
  };
  const goodValidate = await api("/validate", {
    method: "POST",
    body: JSON.stringify({
      session_id: "ses_demoRelease01",
      base_hash: manifest.base_hash,
      draft: titleDraft,
    }),
  });
  check("title change validates", goodValidate.body.ok === true, goodValidate.body.issues);
  check("title change produces one diff", goodValidate.body.diff.total === 1, goodValidate.body.diff);

  const firstApply = await applyJob(api, {
    session_id: "ses_demoRelease01",
    base_hash: manifest.base_hash,
    message: "Clarify release title",
    branch: "main",
    draft: titleDraft,
    options: { allow_warnings: true, backup_policy: "every-apply" },
  });
  check("first apply succeeds", firstApply.commit?.id?.startsWith("c_"), firstApply);
  check("first apply writes the title", readValue("SELECT title FROM session_v2 WHERE id = ?", "ses_demoRelease01") === "Rewrite the 2.4 release notes (edited)");
  check("first apply creates a backup", typeof firstApply.backup?.id === "string", firstApply.backup);
  check("first apply verifies integrity", firstApply.verification.quick_check === "ok", firstApply.verification);

  const stale = await api("/apply", {
    method: "POST",
    body: JSON.stringify({
      session_id: "ses_demoRelease01",
      base_hash: manifest.base_hash,
      message: "stale",
      branch: "main",
      draft: titleDraft,
      options: { allow_warnings: true },
    }),
  });
  const staleJob = stale.status === 202 ? await pollJob(api, stale.body.job_id) : stale;
  check(
    "stale base hash is rejected",
    stale.status === 202 ? staleJob.state === "error" && staleJob.error?.code === "CONFLICT" : stale.body.error?.code === "CONFLICT",
    staleJob,
  );

  manifest = (await api("/session/ses_demoRelease01")).body;
  const secondDraft = {
    session: { title: "Rewrite the 2.4 release notes (second pass)" },
    messages: [],
    deleted_message_ids: [],
  };
  const secondApply = await applyJob(api, {
    session_id: "ses_demoRelease01",
    base_hash: manifest.base_hash,
    message: "Second pass on the title",
    branch: "main",
    draft: secondDraft,
    options: { allow_warnings: true },
  });
  check("second apply succeeds", secondApply.commit?.parent_id === firstApply.commit.id, secondApply.commit);

  const history = await api("/session/ses_demoRelease01/history");
  check("history lists two commits", history.body.commits.length === 2, history.body.commits.length);

  const restore = await api("/session/ses_demoRelease01/restore-commit", {
    method: "POST",
    body: JSON.stringify({
      commit_id: firstApply.commit.id,
      branch: "main",
      message: "Restore first title",
      options: { backup_policy: "every-apply" },
    }),
  });
  check("restore succeeds", restore.status === 200 && restore.body.commit?.kind === "restore", restore.body);
  check(
    "restore returns the earlier title",
    readValue("SELECT title FROM session_v2 WHERE id = ?", "ses_demoRelease01") === "Rewrite the 2.4 release notes (edited)",
    readValue("SELECT title FROM session_v2 WHERE id = ?", "ses_demoRelease01"),
  );

  const manifest2 = (await api("/session/ses_demoTest02")).body;
  const page2 = (await api("/session/ses_demoTest02/messages?offset=0&limit=10")).body.messages;
  const message0 = page2.find((message: any) => message.id === "msg_demo_t2");
  const editMessage = {
    ...message0,
    client_key: message0.id,
    parts: message0.parts.map((part: any) =>
      part.type === "text" ? { ...part, data: { ...part.data, text: part.data.text.replace("The test shares", "This test shares") } } : part,
    ),
  };
  const messageApply = await applyJob(api, {
    session_id: "ses_demoTest02",
    base_hash: manifest2.base_hash,
    message: "Fix typo in explanation",
    branch: "main",
    draft: { session: {}, messages: [editMessage], deleted_message_ids: [] },
    options: { allow_warnings: true },
  });
  check("message edit succeeds", messageApply.commit?.stats.updated === 1, messageApply.commit?.stats);
  const editedText = readValue("SELECT data FROM session_part WHERE message_id = ? AND ordinal = 0", "msg_demo_t2") as string;
  check("message part text changed", editedText.includes("This test shares"));

  const manifest3 = (await api("/session/ses_demoTest02")).body;
  const deleteApply = await applyJob(api, {
    session_id: "ses_demoTest02",
    base_hash: manifest3.base_hash,
    message: "Remove the synthetic shell row",
    branch: "main",
    draft: { session: {}, messages: [], deleted_message_ids: ["msg_demo_t4"] },
    options: { allow_warnings: true, confirmation: "APPLY" },
  });
  check("message delete succeeds", deleteApply.commit?.stats.deleted === 1, deleteApply.commit?.stats);
  check("deleted message is gone", Number(readValue("SELECT COUNT(*) FROM session_message WHERE id = ?", "msg_demo_t4")) === 0);

  const manifest4 = (await api("/session/ses_demoTest02")).body;
  const now = Date.now();
  const insertDraft = {
    session: {},
    messages: [{
      id: null,
      client_key: "draft-1",
      type: "user",
      seq: null,
      time_created: now,
      time_updated: now,
      data: { time: { created: now }, text: "One more thing: document the fix.", metadata: { displayText: "One more thing: document the fix." } },
      parts: [],
    }],
    deleted_message_ids: [],
  };
  const insertApply = await applyJob(api, {
    session_id: "ses_demoTest02",
    base_hash: manifest4.base_hash,
    message: "Append a follow-up",
    branch: "main",
    draft: insertDraft,
    options: { allow_warnings: true },
  });
  check("message insert succeeds", insertApply.commit?.stats.inserted === 1, insertApply.commit?.stats);
  check("inserted message exists", Number(readValue("SELECT COUNT(*) FROM session_message WHERE session_id = ? AND type = 'user'", "ses_demoTest02")) === 2);

  const richManifest = (await api("/session/ses_demoTest02")).body;
  const richNow = Date.now();
  const richCallId = "call_recast_test_1";
  const richApply = await applyJob(api, {
    session_id: "ses_demoTest02",
    base_hash: richManifest.base_hash,
    message: "Append an assistant turn and system message",
    branch: "main",
    draft: {
      session: {},
      deleted_message_ids: [],
      messages: [
        {
          id: null,
          client_key: "assistant-draft",
          type: "assistant",
          seq: null,
          time_created: richNow,
          time_updated: richNow,
          data: {
            time: { created: richNow, completed: richNow },
            agent: "build",
            model: { id: "test-model", providerID: "test-provider" },
            content: [],
            finish: "stop",
            cost: 0,
            tokens: { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } },
          },
          parts: [
            { ordinal: 0, type: "reasoning", call_id: null, time_created: richNow, time_updated: richNow, data: { type: "reasoning", text: "Think first." } },
            { ordinal: 1, type: "text", call_id: null, time_created: richNow, time_updated: richNow, data: { type: "text", text: "Here is the answer." } },
            {
              ordinal: 2,
              type: "tool",
              call_id: richCallId,
              time_created: richNow,
              time_updated: richNow,
              data: {
                type: "tool",
                id: richCallId,
                name: "shell",
                executed: false,
                state: {
                  status: "completed",
                  input: { command: "echo hi" },
                  content: [{ type: "text", text: "hi" }],
                  metadata: {},
                },
                time: { created: richNow, ran: richNow, completed: richNow },
              },
            },
          ],
        },
        {
          id: null,
          client_key: "system-draft",
          type: "system",
          seq: null,
          time_created: richNow,
          time_updated: richNow,
          data: { time: { created: richNow }, text: "System context." },
          parts: [],
        },
      ],
    },
    options: { allow_warnings: true },
  });
  check("rich assistant turn applies", richApply.commit?.stats?.inserted === 2, richApply);
  const richMessages = (await api("/session/ses_demoTest02/messages?offset=0&limit=50")).body.messages as any[];
  const richAssistant = richMessages.find(
    (message) => message.type === "assistant" && Array.isArray(message.parts) && message.parts.some((part: any) => part.call_id === richCallId),
  );
  check(
    "assistant parts are stored in order",
    richAssistant?.parts.map((part: any) => part.type).join(",") === "reasoning,text,tool" &&
      richAssistant.parts[2].data.state.content[0].text === "hi",
    richAssistant,
  );
  check(
    "system message is stored",
    richMessages.some((message) => message.type === "system" && message.data?.text === "System context."),
    richMessages.map((message) => message.type),
  );

  // Instruction values are JSON columns even when the value is text. The
  // memories editor writes typed values; a plain string must round-trip as a
  // JSON string, not as raw text that reads back as invalid JSON.
  const memoryManifest = (await api("/session/ses_demoRelease01")).body;
  const memoryAt = Date.now();
  const memoryApply = await applyJob(api, {
    session_id: "ses_demoRelease01",
    base_hash: memoryManifest.base_hash,
    message: "Add a text memory",
    branch: "main",
    draft: {
      session: {},
      messages: [],
      deleted_message_ids: [],
      instructions: {
        entries: [
          ...memoryManifest.instructions.entries,
          { key: "custom/test-note", value: "hello from recast", removed: false, time_created: memoryAt, time_updated: memoryAt },
        ],
        state: memoryManifest.instructions.state,
      },
    },
    options: { allow_warnings: true },
  });
  check("text memory apply succeeds", Boolean(memoryApply.commit?.id), memoryApply);
  check(
    "text memory is stored as JSON",
    readValue("SELECT value FROM instruction_entry WHERE session_id = ? AND key = ?", "ses_demoRelease01", "custom/test-note") ===
      JSON.stringify("hello from recast"),
    readValue("SELECT value FROM instruction_entry WHERE session_id = ? AND key = ?", "ses_demoRelease01", "custom/test-note"),
  );
  const memoryAfter = (await api("/session/ses_demoRelease01")).body;
  check(
    "text memory reads back as text",
    memoryAfter.instructions.entries.some((entry: any) => entry.key === "custom/test-note" && entry.value === "hello from recast" && !entry.value_raw),
    memoryAfter.instructions.entries.find((entry: any) => entry.key === "custom/test-note"),
  );

  const swapManifest = (await api("/session/ses_demoRelease01")).body;
  const swapApply = await applyJob(api, {
    session_id: "ses_demoRelease01",
    base_hash: swapManifest.base_hash,
    message: "Swap-mode title",
    branch: "main",
    draft: { session: { title: "Swapped title" }, messages: [], deleted_message_ids: [] },
    options: { allow_warnings: true, mode: "swap", confirmation: "APPLY" },
  });
  check("swap apply succeeds", swapApply.mode === "swap", swapApply);
  check("swap writes the title", readValue("SELECT title FROM session_v2 WHERE id = ?", "ses_demoRelease01") === "Swapped title");
  check("swap leaves no staging files", fs.readdirSync(path.dirname(dbPath)).every((name) => !/\.recast-/.test(name)), fs.readdirSync(path.dirname(dbPath)));

  const backups = await api("/backups");
  check("backups are listed", backups.body.backups.length >= 3, backups.body.backups.length);

  const activity = await api("/activity");
  check("activity records writes", activity.body.activity.length >= 5, activity.body.activity.length);

  const search = await api("/session/ses_demoTest02/search?q=flaky");
  check("message search finds a row", search.body.messages.length >= 1, search.body.messages);

  const projects = await api("/projects");
  check("projects list includes two projects", projects.body.projects.length === 2, projects.body.projects.length);
  check(
    "project counts exclude subagent runs",
    projects.body.projects.reduce((sum: number, entry: any) => sum + entry.session_count, 0) === 2,
    projects.body.projects.map((entry: any) => [entry.project.id, entry.session_count]),
  );

  const oldest = backups.body.backups[backups.body.backups.length - 1];
  const restored = await api(`/backups/${oldest.id}/restore`, {
    method: "POST",
    body: JSON.stringify({ confirmation: "RESTORE" }),
  });
  check("full database restore succeeds", restored.status === 200 && restored.body.restored_from?.id === oldest.id, restored.body);
  check("restore reports a safety snapshot", typeof restored.body.safety_backup?.id === "string", restored.body.safety_backup);
  check(
    "restore rolls the database back to the snapshot",
    readValue("SELECT title FROM session_v2 WHERE id = ?", "ses_demoRelease01") === "Rewrite the 2.4 release notes",
    readValue("SELECT title FROM session_v2 WHERE id = ?", "ses_demoRelease01"),
  );
  check("restore leaves no journal behind", fs.readdirSync(path.dirname(dbPath)).every((name) => !/\.recast-/.test(name)), fs.readdirSync(path.dirname(dbPath)));

  // ---- agent library: Claude Code ----
  const agents = await api("/agents");
  check("agents endpoint lists three sources", agents.body.agents?.length === 3, agents.body.agents?.map((entry: any) => entry.id));
  check("claude fixture is detected", agents.body.agents.find((entry: any) => entry.id === "claude")?.session_count === 1);
  check("codex fixture is detected", agents.body.agents.find((entry: any) => entry.id === "codex")?.session_count === 1);

  const claudeList = await api("/agents/claude/sessions");
  check("claude session is listed", claudeList.body.sessions?.length === 1, claudeList.body.sessions);
  check("claude title comes from custom-title", claudeList.body.sessions?.[0]?.title === "Demo Claude session", claudeList.body.sessions?.[0]);
  check("claude counts user and assistant", claudeList.body.sessions?.[0]?.message_count === 2, claudeList.body.sessions?.[0]);

  const claudeDetail = await api("/agents/claude/sessions/claude-demo-session");
  check("claude detail opens", claudeDetail.status === 200 && claudeDetail.body.messages?.length === 2, claudeDetail.body);
  check("claude detail is windowed", claudeDetail.body.window?.total === 2 && claudeDetail.body.window?.offset === 0, claudeDetail.body.window);
  const claudeUser = claudeDetail.body.messages.find((message: any) => message.role === "user");
  const claudeEdit = await api("/agents/claude/sessions/claude-demo-session/apply", {
    method: "POST",
    body: JSON.stringify({
      base_hash: claudeDetail.body.base_hash,
      title: "Renamed Claude",
      edits: [{ message_id: claudeUser.id, part_id: claudeUser.parts[0].id, value: "Edited hello" }],
      allow_running: true,
    }),
  });
  check("claude apply succeeds", claudeEdit.status === 200 && claudeEdit.body.verified === true, claudeEdit.body);
  const claudeFile = path.join(claudeHome, "projects", "C--Projects-demo", "claude-demo-session.jsonl");
  const claudeAfter = fs.readFileSync(claudeFile, "utf8");
  check("claude text is written", claudeAfter.includes("Edited hello"));
  check("claude title is appended", claudeAfter.includes("Renamed Claude"));
  check("claude backup exists on disk", fs.existsSync(claudeEdit.body.backup?.path ?? ""), claudeEdit.body.backup);

  const staleClaude = await api("/agents/claude/sessions/claude-demo-session/apply", {
    method: "POST",
    body: JSON.stringify({
      base_hash: claudeDetail.body.base_hash,
      edits: [{ message_id: claudeUser.id, part_id: claudeUser.parts[0].id, value: "Stale write" }],
      allow_running: true,
    }),
  });
  check("claude stale write is refused", staleClaude.status === 409 && staleClaude.body.error?.code === "AGENT_CONFLICT", staleClaude.body);

  const claudeRestore = await api("/agents/backups/restore", {
    method: "POST",
    body: JSON.stringify({ id: claudeEdit.body.backup.id }),
  });
  check("claude backup restores", claudeRestore.status === 200, claudeRestore.body);
  const claudeRestored = fs.readFileSync(claudeFile, "utf8");
  check("claude text is restored", claudeRestored.includes("Hello Claude") && !claudeRestored.includes("Edited hello"));

  // ---- agent library: Codex ----
  const codexList = await api("/agents/codex/sessions");
  check("codex thread is listed", codexList.body.sessions?.length === 1, codexList.body.sessions);
  check("codex title is read", codexList.body.sessions?.[0]?.title === "Demo Codex thread", codexList.body.sessions?.[0]);
  check("codex main thread is not a subagent", codexList.body.sessions?.[0]?.subagent === false, codexList.body.sessions?.[0]);

  const codexDetail = await api("/agents/codex/sessions/codex-demo-thread");
  check("codex detail opens", codexDetail.status === 200 && codexDetail.body.messages?.length === 2, codexDetail.body);
  check("codex detail is windowed", codexDetail.body.window?.total === 2 && codexDetail.body.window?.offset === 0, codexDetail.body.window);
  check(
    "codex explains display-only edits",
    codexDetail.status === 200 && codexDetail.body.warnings.some((warning: any) => /display-only/i.test(warning.title)),
    codexDetail.body.warnings,
  );
  const codexAgent = codexDetail.body.messages.find((message: any) => message.role === "assistant");
  const codexApply = await api("/agents/codex/sessions/codex-demo-thread/apply", {
    method: "POST",
    body: JSON.stringify({
      base_hash: codexDetail.body.base_hash,
      title: "Renamed Codex",
      edits: [{ message_id: codexAgent.id, part_id: "text", value: "Edited from Codex" }],
    }),
  });
  check("codex apply succeeds", codexApply.status === 200 && codexApply.body.verified === true, codexApply.body);
  const codexHistory = new Database(path.join(codexHome, "thread_history_1.sqlite"), { readonly: true });
  const codexItem = codexHistory.prepare("SELECT item_json FROM thread_items WHERE item_id = ?").get("item-2") as { item_json: string };
  codexHistory.close();
  check("codex history text is written", codexItem.item_json.includes("Edited from Codex"), codexItem.item_json);
  const codexState = new Database(path.join(codexHome, "state_5.sqlite"), { readonly: true });
  const codexThread = codexState.prepare("SELECT name FROM threads WHERE id = ?").get("codex-demo-thread") as { name: string };
  codexState.close();
  check("codex title is written", codexThread.name === "Renamed Codex", codexThread);
  check("codex leaves the rollout untouched", !fs.existsSync(path.join(codexHome, "sessions", "rollout-demo.jsonl")));

  // Server is still healthy after all writes and the restore.
  const health = await api("/health?deep=1");
  check("database quick_check still passes", health.body.integrity === "ok", health.body.integrity);
  check("schema still compatible", health.body.schema.compatible === true);

  await stop(child);
}

async function applyJob(api: (route: string, init?: RequestInit) => Promise<{ status: number; body: any }>, payload: unknown): Promise<any> {
  const response = await api("/apply", { method: "POST", body: JSON.stringify(payload) });
  if (response.status !== 202) throw new Error(`apply rejected: ${JSON.stringify(response.body)}`);
  const job = await pollJob(api, response.body.job_id as string);
  if (job.state === "error") throw new Error(`apply failed: ${JSON.stringify(job.error)}`);
  return job.result;
}

async function pollJob(
  api: (route: string, init?: RequestInit) => Promise<{ status: number; body: any }>,
  id: string,
): Promise<any> {
  for (let attempt = 0; attempt < 300; attempt += 1) {
    await sleep(100);
    const job = (await api(`/jobs/${id}`)).body;
    if (job.state === "done" || job.state === "error") return job;
  }
  throw new Error("apply timed out");
}

function readValue(sql: string, ...params: unknown[]): unknown {
  const db = new Database(dbPath, { readonly: true });
  try {
    const row = db.prepare(sql).get(...params) as Record<string, unknown> | undefined;
    return row ? Object.values(row)[0] : undefined;
  } finally {
    db.close();
  }
}

function writeValue(sql: string, ...params: unknown[]): void {
  const db = new Database(dbPath);
  try {
    db.pragma("busy_timeout = 5000");
    db.prepare(sql).run(...params);
  } finally {
    db.close();
  }
}

async function waitForServer(child: ChildProcess, port: number, logs: string[]): Promise<string> {
  const base = `http://127.0.0.1:${port}`;
  for (let attempt = 0; attempt < 200; attempt += 1) {
    if (child.exitCode !== null) throw new Error(`server exited early\n${logs.join("")}`);
    try {
      const response = await fetch(`${base}/api/token`);
      if (response.ok) return base;
    } catch {
      // not up yet
    }
    await sleep(100);
  }
  throw new Error(`server did not start\n${logs.join("")}`);
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function stop(child: ChildProcess): Promise<void> {
  if (child.exitCode !== null) return;
  child.kill();
  for (let attempt = 0; attempt < 40; attempt += 1) {
    if (child.exitCode !== null) return;
    await sleep(100);
  }
  child.kill("SIGKILL");
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});

