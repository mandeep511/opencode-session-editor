/**
 * Domain types shared by the server and the web client.
 *
 * Field names mirror the OpenCode SQLite columns exactly. Keeping the database
 * vocabulary in one place removes an entire class of mapping bugs, and makes
 * every diff in the UI directly traceable to a column.
 */

export type Json = null | boolean | number | string | Json[] | { [key: string]: Json };

export type Severity = "error" | "warning" | "info";

export type Risk = "low" | "medium" | "high";

export interface Issue {
  id: string;
  severity: Severity;
  path: string;
  title: string;
  detail: string;
  fix?: string;
  source?: "schema" | "session" | "project" | "message" | "part" | "instructions" | "apply" | "database";
}

export interface Session {
  id: string;
  project_id: string;
  workspace_id: string | null;
  parent_id: string | null;
  fork_session_id: string | null;
  fork_boundary: string | null;
  slug: string;
  directory: string;
  path: string | null;
  title: string | null;
  version: string;
  share_url: string | null;
  summary_additions: number | null;
  summary_deletions: number | null;
  summary_files: number | null;
  summary_diffs: Json | null;
  metadata: Json | null;
  cost: number;
  tokens_input: number;
  tokens_output: number;
  tokens_reasoning: number;
  tokens_cache_read: number;
  tokens_cache_write: number;
  revert: Json | null;
  permission: Json | null;
  agent: string | null;
  model: Json | null;
  time_created: number;
  time_updated: number;
  time_busy: number | null;
  time_idle: number | null;
  time_viewed: number | null;
  idle_outcome: string | null;
  time_compacting: number | null;
  time_archived: number | null;
  time_suspended: number | null;
  resume_attempts: number;
}

export type SessionEditableKey = Exclude<keyof Session, "id" | "version">;

export interface Project {
  id: string;
  worktree: string;
  vcs: string | null;
  name: string | null;
  icon_url: string | null;
  icon_url_override: string | null;
  icon_color: string | null;
  time_created: number;
  time_updated: number;
  time_initialized: number | null;
  time_active: number;
  time_archived: number | null;
  sandboxes: Json | null;
  commands: Json | null;
}

export type ProjectEditableKey = Exclude<
  keyof Project,
  "id" | "time_created" | "time_updated"
>;

export interface ProjectDirectory {
  project_id: string;
  directory: string;
  type: string | null;
  strategy: string | null;
  time_created: number;
}

export interface Message {
  id: string;
  session_id: string;
  type: string;
  seq: number;
  time_created: number;
  time_updated: number;
  data: Json;
}

export interface Part {
  message_id: string;
  session_id: string;
  ordinal: number;
  type: string;
  call_id: string | null;
  time_created: number;
  time_updated: number;
  data: Json;
  /** Present only when the stored data was not valid JSON. */
  data_raw?: string;
}

export interface MessageDetail extends Message {
  /** Present only when the stored data was not valid JSON. */
  data_raw?: string;
  parts: Part[];
}

export interface MessageSummary {
  id: string;
  type: string;
  seq: number;
  time_created: number;
  time_updated: number;
  part_count: number;
  bytes: number;
  preview: string;
  tool_names: string[];
}

export interface InstructionEntry {
  key: string;
  value: Json | null;
  /** Present only when the stored value was not valid JSON. */
  value_raw?: string;
  removed: boolean;
  time_created: number;
  time_updated: number;
}

export interface InstructionState {
  epoch_start: number;
  through_seq: number;
  initial_values: Json;
  current_values: Json;
}

export interface Instructions {
  entries: InstructionEntry[];
  state: InstructionState | null;
}

export interface SessionParent {
  id: string;
  title: string | null;
  slug: string;
}

export interface SessionSubagent {
  id: string;
  title: string | null;
  slug: string;
  agent: string | null;
  message_count: number;
  time_created: number;
  time_updated: number;
  busy: boolean;
}

export interface SessionManifest {
  session: Session;
  project: Project;
  project_directories: ProjectDirectory[];
  instructions: Instructions;
  counts: {
    messages: number;
    parts: number;
  };
  base_hash: string;
  branches: BranchInfo[];
  head: CommitSummary | null;
  issues: Issue[];
  parsed_errors: string[];
  /** True while OpenCode marks the session as mid-turn. */
  busy: boolean;
  busy_since: number | null;
  other_busy_in_project: number;
  /** Set when this session is a subagent run; links back to its parent chat. */
  parent_session: SessionParent | null;
  /** Direct subagent sessions owned by this chat, oldest first. */
  subagents: SessionSubagent[];
  /** Raw text for session JSON columns that failed to parse, keyed by column. */
  session_raw: Record<string, string>;
}

export interface SessionActivity {
  busy: boolean;
  busy_since: number | null;
  other_busy_in_project: number;
}

export interface DraftPart {
  ordinal: number | null;
  type: string;
  call_id: string | null;
  time_created: number;
  time_updated: number;
  data: Json;
}

export interface DraftMessage {
  /** null for a message being inserted. */
  id: string | null;
  /** Stable client key for new messages, used for error paths only. */
  client_key: string;
  type: string;
  seq: number | null;
  time_created: number;
  time_updated: number;
  data: Json;
  parts: DraftPart[];
}

export interface Draft {
  /** Only changed fields are sent. */
  session: Partial<Session>;
  project?: Partial<Project> & { directories?: ProjectDirectory[] };
  instructions?: Instructions;
  messages: DraftMessage[];
  deleted_message_ids: string[];
}

export interface FieldDiff {
  path: string;
  label: string;
  before: Json | undefined;
  after: Json | undefined;
  risk: Risk;
}

export interface MessageChange {
  id: string;
  label: string;
  fields: string[];
  client_key?: string;
  preview?: string;
}

export interface DiffSummary {
  session: FieldDiff[];
  project: FieldDiff[];
  directories_added: string[];
  directories_removed: string[];
  instructions: FieldDiff[];
  messages_updated: MessageChange[];
  messages_inserted: MessageChange[];
  messages_deleted: MessageChange[];
  total: number;
}

export interface ValidationResult {
  ok: boolean;
  issues: Issue[];
  diff: DiffSummary;
  base_hash: string;
  current_hash: string;
  conflict: boolean;
  conflict_detail: string | null;
  busy: boolean;
  stats: {
    messages: number;
    parts: number;
    changed_rows: number;
  };
}

export type ApplyMode = "live" | "swap";
export type BackupPolicy = "every-apply" | "daily" | "destructive" | "never";

export interface ApplyOptions {
  mode: "auto" | ApplyMode;
  backup_policy: BackupPolicy;
  allow_warnings: boolean;
  allow_busy: boolean;
  touch_session: boolean;
  verify_integrity: boolean;
  confirmation: string;
}

export interface CommitSummary {
  id: string;
  session_id: string;
  branch: string;
  parent_id: string | null;
  kind: "edit" | "revert" | "restore";
  message: string;
  author: string;
  created_at: number;
  applied_at: number | null;
  mode: ApplyMode | null;
  backup_id: string | null;
  stats: { total: number; inserted: number; updated: number; deleted: number };
}

export interface CommitDetail extends CommitSummary {
  diff: DiffSummary;
  db_before: string | null;
  db_after: string | null;
}

export interface BranchInfo {
  name: string;
  session_id: string;
  head: string | null;
  created_at: number;
  updated_at: number;
}

export interface BackupInfo {
  id: string;
  path: string;
  size: number;
  created_at: number;
  reason: string;
  session_id: string | null;
  commit_id: string | null;
  integrity: "ok" | "failed" | "unknown";
  kind: "full" | "session";
}

export interface OpenCodeProcess {
  pid: number;
  name: string;
  path: string | null;
}

export interface HealthReport {
  db_path: string;
  db_exists: boolean;
  db_size: number;
  wal_size: number;
  shm_size: number;
  writable: boolean;
  journal_mode: string;
  integrity: "ok" | "failed" | "unknown";
  schema: SchemaReport;
  sessions: number;
  projects: number;
  opencode_running: boolean;
  opencode_processes: OpenCodeProcess[];
  backup_available: boolean;
  latest_backup: BackupInfo | null;
  disk_free: number;
  disk_required: number;
  recovery_pending: boolean;
  version: string | null;
}

export interface SchemaReport {
  compatible: boolean;
  fingerprint: string;
  opencode_version: string | null;
  missing_tables: string[];
  missing_columns: string[];
  extra_columns: string[];
  checked_at: number;
}

export interface SessionListItem {
  id: string;
  title: string | null;
  slug: string;
  directory: string;
  project_id: string;
  project_name: string | null;
  project_worktree: string;
  parent_id: string | null;
  message_count: number;
  cost: number;
  time_created: number;
  time_updated: number;
  time_archived: number | null;
  agent: string | null;
  model: Json | null;
  busy: boolean;
}

export interface ApplyResult {
  commit: CommitSummary;
  mode: ApplyMode;
  backup: BackupInfo | null;
  duration_ms: number;
  warnings: Issue[];
  opencode_running: boolean;
  restart_suggested: boolean;
  verification: {
    rows_written: number;
    hash_before: string;
    hash_after: string;
    quick_check: "ok" | "skipped" | "failed";
  };
}

export interface RestoreResult {
  restored_from: BackupInfo;
  safety_backup: BackupInfo;
  duration_ms: number;
}

export interface ServerStatus {
  app: "recast";
  version: string;
  read_only: boolean;
  data_dir: string;
  db_path: string;
  port: number;
  started_at: number;
  schema: SchemaReport;
  health: HealthReport;
  config: PublicConfig;
  recovery: RecoveryReport | null;
}

export interface PublicConfig {
  db_path: string;
  author: string;
  backup_policy: BackupPolicy;
  backup_retention: number;
  swap_allowed: boolean;
  require_integrity_check: boolean;
  default_branch: string;
}

export interface RecoveryReport {
  needed: boolean;
  journal: string | null;
  state: string | null;
  recovered: boolean;
  message: string;
}

export interface ApiErrorBody {
  error: {
    code: string;
    message: string;
    hint?: string;
    details?: unknown;
  };
}

export interface ProjectSummary {
  project: Project;
  session_count: number;
  directories: ProjectDirectory[];
}

export interface JobRecord {
  id: string;
  kind: "apply";
  state: "queued" | "running" | "done" | "error";
  stage: string;
  progress: number;
  created_at: number;
  started_at: number | null;
  finished_at: number | null;
  stages: { name: string; at: number }[];
  result?: ApplyResult;
  error?: {
    code: string;
    message: string;
    hint?: string;
    details?: unknown;
  };
}
