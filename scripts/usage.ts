/**
 * Builds the public token and skill ledger from local coding-agent logs.
 *
 * Sources:
 *   OpenCode      ~/.local/share/opencode/opencode.db
 *   Claude Code   ~/.claude/projects/<project>/*.jsonl
 *   Codex         ~/.codex/sessions/**\/*.jsonl[.zst]
 *
 * The script never writes a local path, session id or message body into the
 * repository. It writes docs/usage.json and two generated blocks in README.md.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import Database from "better-sqlite3";

type Harness = "OpenCode" | "Claude Code" | "Codex";

interface UsageRow {
  harness: Harness;
  model: string;
  input: number;
  output: number;
  reasoning: number;
  cacheRead: number;
  cacheWrite: number;
  sessions: number;
}

interface SkillRow {
  harness: Harness;
  skill: string;
  uses: number;
}

interface Snapshot {
  version: 1;
  repo: string;
  sources: Harness[];
  sessions: number;
  range: { from: string | null; to: string | null };
  rows: UsageRow[];
  skills: SkillRow[];
}

const USAGE_START = "<!-- recast:usage:start -->";
const USAGE_END = "<!-- recast:usage:end -->";
const SKILLS_START = "<!-- recast:skills:start -->";
const SKILLS_END = "<!-- recast:skills:end -->";

const repoRoot = process.cwd();
const repoName = "recast";
const write = process.argv.includes("--write") || (!process.argv.includes("--check") && !process.argv.includes("--print"));
const check = process.argv.includes("--check");
const printOnly = process.argv.includes("--print");

const numberFormat = new Intl.NumberFormat("en-US");
const shortDate = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });

function normalizePath(value: string): string {
  return path.resolve(value).replace(/\\/g, "/").replace(/\/+$/, "").toLowerCase();
}

function isInside(candidate: string, root: string): boolean {
  const normalized = normalizePath(candidate);
  return normalized === root || normalized.startsWith(`${root}/`);
}

function addUsage(
  bucket: Map<string, UsageRow>,
  harness: Harness,
  model: string,
  tokens: { input: number; output: number; reasoning: number; cacheRead: number; cacheWrite: number },
): void {
  const key = `${harness}\u0000${model}`;
  const row = bucket.get(key) ?? {
    harness,
    model,
    input: 0,
    output: 0,
    reasoning: 0,
    cacheRead: 0,
    cacheWrite: 0,
    sessions: 0,
  };
  row.input += tokens.input;
  row.output += tokens.output;
  row.reasoning += tokens.reasoning;
  row.cacheRead += tokens.cacheRead;
  row.cacheWrite += tokens.cacheWrite;
  bucket.set(key, row);
}

function addSkill(bucket: Map<string, SkillRow>, harness: Harness, skill: string): void {
  const clean = skill.trim().replace(/^skill[:/]/i, "");
  if (!clean) return;
  const key = `${harness}\u0000${clean}`;
  const row = bucket.get(key) ?? { harness, skill: clean, uses: 0 };
  row.uses += 1;
  bucket.set(key, row);
}

function asNumber(value: unknown): number {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

function asRecord(value: unknown): Record<string, unknown> {
  return typeof value === "object" && value !== null ? (value as Record<string, unknown>) : {};
}

function mergeRange(range: { from: string | null; to: string | null }, value: number | string | null | undefined): void {
  if (value === null || value === undefined) return;
  const date = typeof value === "number" ? new Date(value) : new Date(value);
  if (Number.isNaN(date.getTime())) return;
  const iso = date.toISOString();
  if (!range.from || iso < range.from) range.from = iso;
  if (!range.to || iso > range.to) range.to = iso;
}

// ---------------------------------------------------------------------------
// OpenCode
// ---------------------------------------------------------------------------

function collectOpenCode(
  usage: Map<string, UsageRow>,
  skills: Map<string, SkillRow>,
  range: { from: string | null; to: string | null },
): { sessions: number; found: boolean } {
  const dbPath =
    process.env.RECAST_USAGE_OPENCODE_DB ??
    path.join(os.homedir(), ".local", "share", "opencode", "opencode.db");
  if (!fs.existsSync(dbPath)) return { sessions: 0, found: false };

  let db: Database.Database | null = null;
  try {
    db = new Database(dbPath, { readonly: true, fileMustExist: true, timeout: 5000 });
    const root = normalizePath(repoRoot);
    const sessions = db
      .prepare("SELECT id, directory, time_created, time_updated FROM session_v2")
      .all() as { id: string; directory: string; time_created: number; time_updated: number }[];
    const matching = sessions.filter((session) => session.directory && isInside(session.directory, root));
    if (matching.length === 0) return { sessions: 0, found: true };

    const messageStmt = db.prepare(
      "SELECT data FROM session_message WHERE session_id = ? AND type = 'assistant'",
    );
    const skillStmt = db.prepare(
      "SELECT json_extract(data, '$.state.input') AS input FROM session_part WHERE session_id = ? AND type = 'tool' AND json_extract(data, '$.name') = 'skill'",
    );

    for (const session of matching) {
      mergeRange(range, session.time_created);
      mergeRange(range, session.time_updated);
      const perSession = new Map<string, { tokens: { input: number; output: number; reasoning: number; cacheRead: number; cacheWrite: number } }>();
      for (const row of messageStmt.iterate(session.id) as Iterable<{ data: string }>) {
        let data: Record<string, unknown>;
        try { data = asRecord(JSON.parse(row.data)); } catch { continue; }
        const model = asRecord(data.model);
        const provider = typeof model.providerID === "string" ? model.providerID : "unknown";
        const id = typeof model.id === "string" ? model.id : typeof model.modelID === "string" ? model.modelID : "unknown";
        const name = `${provider}/${id}`;
        const tokens = asRecord(data.tokens);
        const cache = asRecord(tokens.cache);
        const values = {
          input: asNumber(tokens.input),
          output: asNumber(tokens.output),
          reasoning: asNumber(tokens.reasoning),
          cacheRead: asNumber(cache.read),
          cacheWrite: asNumber(cache.write),
        };
        addUsage(usage, "OpenCode", name, values);
        perSession.set(name, { tokens: values });
      }
      for (const name of perSession.keys()) {
        const row = usage.get(`OpenCode\u0000${name}`);
        if (row) row.sessions += 1;
      }
      for (const row of skillStmt.iterate(session.id) as Iterable<{ input: string | null }>) {
        if (!row.input) continue;
        try {
          const input = asRecord(JSON.parse(row.input));
          const skill = input.id ?? input.name ?? input.skill;
          if (typeof skill === "string") addSkill(skills, "OpenCode", skill);
        } catch {
          // ignore unparsable tool input
        }
      }
    }
    return { sessions: matching.length, found: true };
  } catch (error) {
    console.warn(`usage: OpenCode history was not readable (${(error as Error).message})`);
    return { sessions: 0, found: false };
  } finally {
    try { db?.close(); } catch { /* ignore */ }
  }
}

// ---------------------------------------------------------------------------
// Claude Code
// ---------------------------------------------------------------------------

function claudeProjectSlug(): string {
  return normalizePath(repoRoot)
    .replace(/^([a-z]):\//, "$1--")
    .replace(/[/\\]+/g, "-");
}

function collectClaude(
  usage: Map<string, UsageRow>,
  skills: Map<string, SkillRow>,
  range: { from: string | null; to: string | null },
): { sessions: number; found: boolean } {
  const root = path.join(os.homedir(), ".claude", "projects");
  if (!fs.existsSync(root)) return { sessions: 0, found: false };
  const slug = claudeProjectSlug().toLowerCase();
  const project = fs
    .readdirSync(root, { withFileTypes: true })
    .find((entry) => entry.isDirectory() && entry.name.toLowerCase() === slug);
  if (!project) return { sessions: 0, found: false };

  let sessions = 0;
  let anyUsage = false;
  const files = fs.readdirSync(path.join(root, project.name)).filter((name) => name.endsWith(".jsonl"));
  for (const file of files) {
    const seenMessages = new Set<string>();
    let sessionCounted = false;
    const lines = fs.readFileSync(path.join(root, project.name, file), "utf8").split(/\r?\n/);
    for (const line of lines) {
      if (!line.trim()) continue;
      let entry: Record<string, unknown>;
      try { entry = asRecord(JSON.parse(line)); } catch { continue; }
      const message = asRecord(entry.message);
      if (entry.type !== "assistant" || !message.usage) continue;
      const id =
        typeof message.id === "string"
          ? message.id
          : typeof entry.uuid === "string"
            ? entry.uuid
            : "";
      if (id && seenMessages.has(id)) continue;
      if (id) seenMessages.add(id);

      const model = typeof message.model === "string" ? message.model : "unknown";
      const details = asRecord(message.usage);
      addUsage(usage, "Claude Code", model, {
        input: asNumber(details.input_tokens),
        output: asNumber(details.output_tokens),
        reasoning: asNumber(details.reasoning_output_tokens),
        cacheRead: asNumber(details.cache_read_input_tokens),
        cacheWrite: asNumber(details.cache_creation_input_tokens),
      });
      const row = usage.get(`Claude Code\u0000${model}`);
      if (row && !sessionCounted) {
        row.sessions += 1;
        sessionCounted = true;
        sessions += 1;
      }
      anyUsage = true;
      mergeRange(range, typeof entry.timestamp === "string" ? entry.timestamp : null);

      const content = Array.isArray(message.content) ? message.content : [];
      for (const block of content) {
        const item = asRecord(block);
        if (item.type !== "tool_use" || String(item.name).toLowerCase() !== "skill") continue;
        const input = asRecord(item.input);
        const skill = input.skill ?? input.name ?? input.id;
        if (typeof skill === "string") addSkill(skills, "Claude Code", skill);
      }
    }
  }
  return { sessions, found: anyUsage || sessions > 0 };
}

// ---------------------------------------------------------------------------
// Codex
// ---------------------------------------------------------------------------

function readCodexFile(file: string): string | null {
  if (file.endsWith(".jsonl")) return fs.readFileSync(file, "utf8");
  try {
    return execFileSync("zstd", ["-dc", file], {
      encoding: "utf8",
      maxBuffer: 256 * 1024 * 1024,
      windowsHide: true,
    });
  } catch {
    return null;
  }
}

function codexSkillFromArguments(value: unknown): string | null {
  if (typeof value !== "string") return null;
  try {
    const parsed = asRecord(JSON.parse(value));
    const skill = parsed.skill ?? parsed.name ?? parsed.id;
    if (typeof skill === "string" && skill.trim()) return skill.trim();
  } catch {
    // fall through to path extraction
  }
  const match = value.match(/[/\\]([A-Za-z0-9._-]+)[/\\]SKILL\.md/i);
  return match?.[1] ?? null;
}

function collectCodex(
  usage: Map<string, UsageRow>,
  skills: Map<string, SkillRow>,
  range: { from: string | null; to: string | null },
): { sessions: number; found: boolean } {
  const root = path.join(os.homedir(), ".codex", "sessions");
  if (!fs.existsSync(root)) return { sessions: 0, found: false };
  const files: string[] = [];
  const walk = (directory: string): void => {
    for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
      const full = path.join(directory, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (/\.jsonl(\.zst)?$/.test(entry.name)) files.push(full);
    }
  };
  walk(root);

  let sessions = 0;
  let found = false;
  for (const file of files) {
    const text = readCodexFile(file);
    if (!text) continue;
    let cwd: string | null = null;
    let matched = false;
    let model = "unknown";
    let finalUsage: Record<string, unknown> | null = null;
    const sessionSkills = new Set<string>();
    const lines = text.split(/\r?\n/);
    for (const line of lines) {
      if (!line.trim()) continue;
      let entry: Record<string, unknown>;
      try { entry = asRecord(JSON.parse(line)); } catch { continue; }
      const payload = asRecord(entry.payload);
      if (entry.type === "session_meta") {
        cwd = typeof payload.cwd === "string" ? payload.cwd : null;
        if (cwd && !isInside(cwd, normalizePath(repoRoot))) break;
        matched = true;
        mergeRange(range, typeof payload.timestamp === "string" ? payload.timestamp : null);
        continue;
      }
      if (entry.type === "turn_context") {
        const collaboration = asRecord(payload.collaboration_mode);
        const settings = asRecord(collaboration.settings);
        const next = payload.model ?? settings.model;
        if (typeof next === "string" && next) model = next;
        continue;
      }
      if (entry.type === "event_msg" && payload.type === "token_count") {
        const info = asRecord(payload.info);
        const total = asRecord(info.total_token_usage);
        if (Object.keys(total).length > 0) finalUsage = total;
        continue;
      }
      if (entry.type === "response_item" && payload.type === "function_call") {
        const name = typeof payload.name === "string" ? payload.name : "";
        const args = payload.arguments;
        if (name.toLowerCase().includes("skill")) {
          const skill = codexSkillFromArguments(args);
          if (skill) sessionSkills.add(skill);
        } else {
          const skill = codexSkillFromArguments(args);
          if (skill) sessionSkills.add(skill);
        }
      }
    }
    if (!matched || !cwd || !isInside(cwd, normalizePath(repoRoot))) continue;
    found = true;
    if (finalUsage) {
      const cacheRead = asNumber(finalUsage.cached_input_tokens);
      const cacheWrite = asNumber(finalUsage.cache_write_input_tokens);
      addUsage(usage, "Codex", model, {
        input: asNumber(finalUsage.input_tokens),
        output: asNumber(finalUsage.output_tokens),
        reasoning: asNumber(finalUsage.reasoning_output_tokens),
        cacheRead,
        cacheWrite,
      });
      const row = usage.get(`Codex\u0000${model}`);
      if (row) row.sessions += 1;
      sessions += 1;
    }
    for (const skill of sessionSkills) addSkill(skills, "Codex", skill);
  }
  return { sessions, found };
}

// ---------------------------------------------------------------------------
// Render
// ---------------------------------------------------------------------------

function compact(value: number): string {
  if (value >= 1_000_000_000) return `${(value / 1_000_000_000).toFixed(1)}B`;
  if (value >= 1_000_000) return `${(value / 1_000_000).toFixed(value >= 10_000_000 ? 0 : 1)}M`;
  if (value >= 1_000) return `${(value / 1_000).toFixed(value >= 100_000 ? 0 : 1)}K`;
  return numberFormat.format(value);
}

function dateLabel(value: string | null): string {
  if (!value) return "unknown";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "unknown" : shortDate.format(date);
}

function escapeCell(value: string): string {
  return value.replace(/\|/g, "\\|").replace(/\n/g, " ");
}

function totalOf(row: UsageRow): number {
  return row.input + row.output + row.reasoning + row.cacheRead + row.cacheWrite;
}

function renderUsage(snapshot: Snapshot): string {
  const rows = snapshot.rows;
  const total = rows.reduce(
    (sum, row) => ({
      input: sum.input + row.input,
      output: sum.output + row.output,
      reasoning: sum.reasoning + row.reasoning,
      cacheRead: sum.cacheRead + row.cacheRead,
      cacheWrite: sum.cacheWrite + row.cacheWrite,
    }),
    { input: 0, output: 0, reasoning: 0, cacheRead: 0, cacheWrite: 0 },
  );
  const tokens = total.input + total.output + total.reasoning + total.cacheRead + total.cacheWrite;
  const models = new Set(rows.map((row) => row.model)).size;
  const sessions = snapshot.sessions;
  const sessionLabel = sessions === 1 ? "session" : "sessions";
  const modelLabel = models === 1 ? "model" : "models";
  const windowLabel =
    snapshot.range.from && snapshot.range.to && dateLabel(snapshot.range.from) !== dateLabel(snapshot.range.to)
      ? `${dateLabel(snapshot.range.from)} to ${dateLabel(snapshot.range.to)}`
      : dateLabel(snapshot.range.from ?? snapshot.range.to);
  const summary =
    sessions === 0
      ? "No matching session logs were found for this checkout. Run `npm run usage:update` on a machine with agent history."
      : `${sessions} ${sessionLabel} in this checkout moved ${compact(tokens)} tokens through ${models} ${modelLabel}. Cache reads dominate, which is what a long agent loop actually looks like.`;

  const table = [
    "| Harness | Model | Input | Output | Reasoning | Cache read | Cache write |",
    "| --- | --- | ---: | ---: | ---: | ---: | ---: |",
    ...rows.map(
      (row) =>
        `| ${row.harness} | \`${escapeCell(row.model)}\` | ${numberFormat.format(row.input)} | ${numberFormat.format(row.output)} | ${numberFormat.format(row.reasoning)} | ${numberFormat.format(row.cacheRead)} | ${numberFormat.format(row.cacheWrite)} |`,
    ),
    ...(rows.length > 0
      ? [
          `| **Total** | | **${numberFormat.format(total.input)}** | **${numberFormat.format(total.output)}** | **${numberFormat.format(total.reasoning)}** | **${numberFormat.format(total.cacheRead)}** | **${numberFormat.format(total.cacheWrite)}** |`,
        ]
      : []),
  ];

  return [
    USAGE_START,
    "",
    "### The token ledger",
    "",
    summary,
    "",
    ...(rows.length > 0
      ? [
          table.join("\n"),
          "",
          `<sub>Window: ${windowLabel} · sources: ${snapshot.sources.join(", ") || "none"}. Counts are exactly what each harness recorded; cache reads are shown separately and are not double-counted in the totals above. Definitions and refresh instructions live in [docs/USAGE.md](docs/USAGE.md).</sub>`,
        ]
      : [
          "<sub>Run `npm run usage:update` after a coding session to fill this ledger.</sub>",
        ]),
    "",
    USAGE_END,
  ].join("\n");
}

function renderSkills(snapshot: Snapshot): string {
  const skills = snapshot.skills;
  const uses = skills.reduce((sum, row) => sum + row.uses, 0);
  const summary =
    skills.length === 0
      ? "No skill calls were recorded in the matching sessions."
      : `${skills.length} ${skills.length === 1 ? "skill" : "skills"} answered ${uses} ${uses === 1 ? "call" : "calls"} while this checkout was being built.`;
  const table = [
    "| Skill | Harness | Calls |",
    "| --- | --- | ---: |",
    ...skills.map((row) => `| \`${escapeCell(row.skill)}\` | ${row.harness} | ${row.uses} |`),
  ];
  return [
    SKILLS_START,
    "",
    "### Skills in the room",
    "",
    summary,
    "",
    ...(skills.length > 0
      ? [
          table.join("\n"),
          "",
          "<sub>Extracted from explicit skill tool calls in local session logs. No prompts or message bodies leave the machine.</sub>",
        ]
      : []),
    "",
    SKILLS_END,
  ].join("\n");
}

function replaceBlock(readme: string, start: string, end: string, block: string): string {
  const startIndex = readme.indexOf(start);
  const endIndex = readme.indexOf(end);
  if (startIndex === -1 || endIndex === -1 || endIndex < startIndex) {
    throw new Error(`README is missing the generated markers ${start} / ${end}`);
  }
  return `${readme.slice(0, startIndex)}${block}${readme.slice(endIndex + end.length)}`;
}

function readReadme(): string {
  const file = path.join(repoRoot, "README.md");
  if (!fs.existsSync(file)) throw new Error("README.md is missing");
  return fs.readFileSync(file, "utf8");
}

function writeReadme(snapshot: Snapshot): void {
  const file = path.join(repoRoot, "README.md");
  let readme = readReadme();
  readme = replaceBlock(readme, USAGE_START, USAGE_END, renderUsage(snapshot));
  readme = replaceBlock(readme, SKILLS_START, SKILLS_END, renderSkills(snapshot));
  fs.writeFileSync(file, readme);
}

function loadSnapshot(): Snapshot {
  return JSON.parse(fs.readFileSync(path.join(repoRoot, "docs", "usage.json"), "utf8")) as Snapshot;
}

function writeSnapshot(snapshot: Snapshot): void {
  fs.mkdirSync(path.join(repoRoot, "docs"), { recursive: true });
  fs.writeFileSync(path.join(repoRoot, "docs", "usage.json"), `${JSON.stringify(snapshot, null, 2)}\n`);
}

function previousSnapshot(): Snapshot | null {
  const file = path.join(repoRoot, "docs", "usage.json");
  if (!fs.existsSync(file)) return null;
  try {
    return JSON.parse(fs.readFileSync(file, "utf8")) as Snapshot;
  } catch {
    return null;
  }
}

function collect(): Snapshot {
  const usage = new Map<string, UsageRow>();
  const skills = new Map<string, SkillRow>();
  const range: { from: string | null; to: string | null } = { from: null, to: null };

  const opencode = collectOpenCode(usage, skills, range);
  const claude = collectClaude(usage, skills, range);
  const codex = collectCodex(usage, skills, range);

  const rows = [...usage.values()]
    .map((row) => ({ ...row }))
    .sort((a, b) => a.harness.localeCompare(b.harness) || a.model.localeCompare(b.model));
  const skillRows = [...skills.values()]
    .map((row) => ({ ...row }))
    .sort((a, b) => b.uses - a.uses || a.skill.localeCompare(b.skill) || a.harness.localeCompare(b.harness));
  const sources = [...new Set(rows.map((row) => row.harness))];

  return {
    version: 1,
    repo: repoName,
    sources,
    sessions: opencode.sessions + claude.sessions + codex.sessions,
    range,
    rows,
    skills: skillRows,
  };
}

function main(): void {
  if (check) {
    const snapshot = loadSnapshot();
    const readme = readReadme();
    const expected = replaceBlock(
      replaceBlock(readme, USAGE_START, USAGE_END, renderUsage(snapshot)),
      SKILLS_START,
      SKILLS_END,
      renderSkills(snapshot),
    );
    if (expected !== readme) {
      console.error("usage:check: README generated sections do not match docs/usage.json.");
      console.error("Run `npm run usage:update`, review the diff, and commit it.");
      process.exit(1);
    }
    console.info("usage:check: generated sections match docs/usage.json");
    return;
  }

  const snapshot = collect();
  if (printOnly) {
    console.info(renderUsage(snapshot));
    console.info("");
    console.info(renderSkills(snapshot));
    return;
  }

  if (write) {
    const previous = previousSnapshot();
    if (snapshot.rows.length === 0 && previous && previous.rows.length > 0) {
      console.error("usage:update: no matching session logs were found; keeping the committed ledger.");
      console.error("usage:update: delete docs/usage.json only if you truly want to show an empty ledger.");
      process.exit(1);
    }
    writeSnapshot(snapshot);
    writeReadme(snapshot);
    const total = snapshot.rows.reduce((sum, row) => sum + totalOf(row), 0);
    console.info(
      `usage:update: ${snapshot.sessions} sessions, ${snapshot.rows.length} model rows, ${compact(total)} tokens, ${snapshot.skills.length} skills`,
    );
    console.info("usage:update: wrote docs/usage.json and refreshed README.md");
  }
}

main();
