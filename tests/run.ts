import { spawn, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import Database from "better-sqlite3";
import { fileURLToPath } from "node:url";
import { createDemoDb } from "./fixtures";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const tempRoot = path.join(os.tmpdir(), `recast-test-${Date.now()}`);
const dbPath = path.join(tempRoot, "opencode.db");
const home = path.join(tempRoot, "recast-home");
fs.mkdirSync(tempRoot, { recursive: true });
createDemoDb(dbPath);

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
        RECAST_DB: dbPath,
        RECAST_HOME: home,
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

  const status = await api("/status");
  check("status is compatible", status.status === 200 && status.body.schema.compatible, status.body);
  check("status reports the demo database", status.body.health.db_exists === true);
  check("status counts three sessions", status.body.health.sessions === 3, status.body.health.sessions);

  const sessions = await api("/sessions?q=");
  check("session list returns three sessions", sessions.body.sessions.length === 3, sessions.body.sessions.length);

  let manifest = (await api("/session/ses_demoRelease01")).body;
  check("manifest counts four messages", manifest.counts.messages === 4, manifest.counts.messages);
  check("manifest counts four parts", manifest.counts.parts === 4, manifest.counts);
  check("manifest has a base hash", typeof manifest.base_hash === "string" && manifest.base_hash.length === 64);
  check("manifest instructions include the guidance key", manifest.instructions.entries.length === 1);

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
    "session list marks the busy row",
    busyList.find((session: any) => session.id === "ses_demoChild03")?.busy === true,
    busyList,
  );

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
