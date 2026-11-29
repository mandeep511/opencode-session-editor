/**
 * Types for the agent library: the cross-agent index that sits next to the
 * OpenCode editor. Every agent is normalised into the same read surface, so the
 * UI never has to know whether a session is a SQLite row or a JSONL file.
 */

import type { Json } from "./types";

export type AgentId = "opencode" | "claude" | "codex";
export type AgentSource = AgentId | "all";

export type AgentStatus = "ready" | "limited" | "missing" | "incompatible";
export type AgentWriteMode = "full" | "limited" | "read-only";

export type AgentLocationKind = "database" | "directory" | "file" | "package";

export interface AgentLocation {
  label: string;
  path: string;
  kind: AgentLocationKind;
  exists: boolean;
  writable: boolean;
  bytes: number | null;
  /** Why this location matters, or why it is not writable. */
  note?: string;
}

export interface AgentCapabilities {
  browse: boolean;
  edit_title: boolean;
  edit_messages: boolean;
  edit_tools: boolean;
  edit_memories: boolean;
  history: boolean;
  restore: boolean;
}

export interface AgentInfo {
  id: AgentId;
  name: string;
  short: string;
  tagline: string;
  status: AgentStatus;
  write_mode: AgentWriteMode;
  /** Where the agent keeps its data, in reading order. */
  locations: AgentLocation[];
  session_count: number;
  project_count: number;
  /** Codex helper threads, counted separately from main sessions. */
  subagent_count?: number;
  running: boolean;
  processes: string[];
  detected: {
    cli: boolean;
    desktop: boolean;
    ide: boolean;
    store: boolean;
  };
  capabilities: AgentCapabilities;
  /** Plain-language limits the user should know before editing. */
  notes: string[];
  version: string | null;
  last_activity: number | null;
}

export interface AgentsResponse {
  agents: AgentInfo[];
  scanned_at: number;
  home: string;
  platform: string;
}

export type AgentMessageRole = "user" | "assistant" | "system" | "tool";

export type AgentPartType = "text" | "thinking" | "tool" | "tool-result" | "image" | "attachment" | "notice";

export interface AgentPart {
  /** Stable inside one message; usually the content-block index. */
  id: string;
  type: AgentPartType;
  text?: string;
  name?: string;
  input?: Json;
  output?: string;
  state?: "ok" | "error" | "pending";
  meta?: string;
  editable: boolean;
}

export interface AgentMessage {
  id: string;
  role: AgentMessageRole;
  created_at: number | null;
  label: string;
  parts: AgentPart[];
  editable: boolean;
  /** Free-form facts shown in the details rail. */
  meta?: Record<string, Json>;
}

export interface AgentSessionRow {
  /** `${agent}:${id}`. Safe across sources. */
  key: string;
  agent: AgentId;
  id: string;
  title: string;
  project: string;
  directory: string;
  created_at: number | null;
  updated_at: number | null;
  message_count: number;
  model: string | null;
  archived: boolean;
  path: string;
  preview: string;
  busy: boolean;
  editable: boolean;
  /** Codex spawns helper threads; they are real history but not main sessions. */
  subagent?: boolean;
}

export interface AgentSessionsResponse {
  agent: AgentId;
  sessions: AgentSessionRow[];
  scanned_at: number;
}

export interface AgentWarning {
  tone: "info" | "warn" | "danger";
  title: string;
  detail: string;
}

export interface AgentSessionDetail {
  key: string;
  agent: AgentId;
  id: string;
  title: string;
  project: string;
  directory: string;
  model: string | null;
  created_at: number | null;
  updated_at: number | null;
  base_hash: string;
  path: string;
  messages: AgentMessage[];
  counts: { messages: number; parts: number };
  /** The transcript is windowed; large Codex threads can hold thousands of items. */
  window: { offset: number; limit: number; total: number };
  warnings: AgentWarning[];
  write_mode: AgentWriteMode;
  capabilities: AgentCapabilities;
  running: boolean;
  archived: boolean;
  source_kind: "cli" | "desktop" | "ide" | "unknown";
  /** Facts the details rail can show without another request. */
  meta: Record<string, Json>;
}

export interface AgentTextEdit {
  /** The normalised message id returned by the detail endpoint. */
  message_id: string;
  /** The part id returned by the detail endpoint. */
  part_id: string;
  value: string;
}

export interface AgentApplyRequest {
  base_hash: string;
  /** Omit to leave the title alone; null clears it where the agent allows that. */
  title?: string | null;
  edits: AgentTextEdit[];
  allow_running: boolean;
  /** Repeated label of the session, as a deliberate confirmation. */
  confirmation?: string;
  message?: string;
}

export interface AgentApplyResult {
  agent: AgentId;
  session_id: string;
  written: number;
  title_changed: boolean;
  backup: AgentBackup;
  hash_before: string;
  hash_after: string;
  bytes_before: number;
  bytes_after: number;
  verified: true;
  duration_ms: number;
  warnings: AgentWarning[];
  note: string | null;
}

export interface AgentBackup {
  id: string;
  agent: AgentId;
  session_id: string | null;
  path: string;
  size: number;
  created_at: number;
  reason: string;
  integrity: "ok" | "failed" | "unknown";
}

export interface AgentBackupsResponse {
  backups: AgentBackup[];
  dir: string;
}

export interface AgentRestoreResult {
  restored: AgentBackup;
  safety: AgentBackup;
  verified: true;
}
