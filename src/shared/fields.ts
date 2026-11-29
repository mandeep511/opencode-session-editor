import type { Risk } from "./types";

export type FieldKind =
  | "text"
  | "longtext"
  | "path"
  | "int"
  | "number"
  | "json"
  | "timestamp"
  | "select"
  | "readonly";

export interface FieldMeta {
  key: string;
  label: string;
  kind: FieldKind;
  group: string;
  help: string;
  risk: Risk;
  editable: boolean;
  placeholder?: string;
  options?: { value: string; label: string }[];
  min?: number;
  max?: number;
}

const t = (key: string, label: string, help: string, risk: Risk = "low"): FieldMeta => ({
  key,
  label,
  kind: "text",
  group: "Identity",
  help,
  risk,
  editable: true,
});

export const SESSION_FIELDS: FieldMeta[] = [
  t("title", "Title", "Shown in the session list and window title. Empty titles are allowed by the database but hard to find later.", "low"),
  t("slug", "Slug", "Short handle used in share links and filenames. Lowercase letters, digits and hyphens; must not start with a hyphen.", "medium"),
  t("directory", "Working directory", "The folder this session believes it is running in. Tools resolve relative paths against it. Must be absolute.", "high"),
  { key: "path", label: "Storage path", kind: "path", group: "Location", help: "Optional secondary path recorded by OpenCode. Usually null; some integrations store a session file here.", risk: "medium", editable: true },
  { key: "project_id", label: "Project", kind: "select", group: "Location", help: "Moving a session to another project changes its grouping and default directory. The project must already exist.", risk: "high", editable: true },
  { key: "workspace_id", label: "Workspace", kind: "text", group: "Location", help: "Optional workspace binding used by remote providers. Leave empty for local sessions.", risk: "medium", editable: true },
  { key: "parent_id", label: "Parent session", kind: "text", group: "Relationships", help: "Set when this session is a subagent of another session. Cycles are rejected.", risk: "high", editable: true },
  { key: "fork_session_id", label: "Forked from", kind: "text", group: "Relationships", help: "Session this one was forked from. Informational for most installs.", risk: "medium", editable: true },
  { key: "fork_boundary", label: "Fork boundary", kind: "text", group: "Relationships", help: "Message or sequence marker where the fork happened. Free-form; OpenCode may not use it.", risk: "medium", editable: true },
  { key: "agent", label: "Default agent", kind: "text", group: "Model", help: "Agent used for the next turn, for example build or plan. Unknown agents fall back to the configured default.", risk: "medium", editable: true },
  { key: "model", label: "Model", kind: "json", group: "Model", help: "JSON object with providerID and model id, optionally variant. Example: {\"providerID\":\"opencode\",\"id\":\"gpt-5\"}.", risk: "high", editable: true },
  { key: "permission", label: "Session permissions", kind: "json", group: "Model", help: "Array of rules: {\"action\":\"shell\",\"resource\":\"*\",\"effect\":\"allow\"}. Effects are allow, deny or ask.", risk: "high", editable: true },
  { key: "share_url", label: "Share URL", kind: "text", group: "Sharing", help: "Public URL if this session was shared. Editing it does not publish or unpublish anything.", risk: "low", editable: true },
  { key: "cost", label: "Cost (USD)", kind: "number", group: "Accounting", help: "Accumulated cost shown in the session list. Changing it does not change billing; it only changes the recorded figure.", risk: "low", editable: true, min: 0 },
  { key: "tokens_input", label: "Input tokens", kind: "int", group: "Accounting", help: "Recorded input token count. Non-negative.", risk: "low", editable: true, min: 0 },
  { key: "tokens_output", label: "Output tokens", kind: "int", group: "Accounting", help: "Recorded output token count. Non-negative.", risk: "low", editable: true, min: 0 },
  { key: "tokens_reasoning", label: "Reasoning tokens", kind: "int", group: "Accounting", help: "Recorded reasoning token count. Non-negative.", risk: "low", editable: true, min: 0 },
  { key: "tokens_cache_read", label: "Cache read tokens", kind: "int", group: "Accounting", help: "Recorded cache-read token count. Non-negative.", risk: "low", editable: true, min: 0 },
  { key: "tokens_cache_write", label: "Cache write tokens", kind: "int", group: "Accounting", help: "Recorded cache-write token count. Non-negative.", risk: "low", editable: true, min: 0 },
  { key: "summary_additions", label: "Summary additions", kind: "int", group: "Summary", help: "Lines added in the change summary. Null means no summary was recorded.", risk: "low", editable: true, min: 0 },
  { key: "summary_deletions", label: "Summary deletions", kind: "int", group: "Summary", help: "Lines deleted in the change summary.", risk: "low", editable: true, min: 0 },
  { key: "summary_files", label: "Summary files", kind: "int", group: "Summary", help: "Number of files in the change summary.", risk: "low", editable: true, min: 0 },
  { key: "summary_diffs", label: "Summary diffs", kind: "json", group: "Summary", help: "Structured diff summary. Shape depends on the OpenCode version; invalid JSON blocks the write.", risk: "medium", editable: true },
  { key: "metadata", label: "Metadata", kind: "json", group: "Advanced", help: "Free-form JSON owned by OpenCode and integrations. Unknown keys are preserved.", risk: "medium", editable: true },
  { key: "revert", label: "Revert marker", kind: "json", group: "Advanced", help: "Records a revert point used by OpenCode's undo. Editing it can change what its undo does.", risk: "high", editable: true },
  { key: "time_created", label: "Created at", kind: "timestamp", group: "Lifecycle", help: "Milliseconds since the Unix epoch. Used for ordering sessions.", risk: "medium", editable: true },
  { key: "time_updated", label: "Updated at", kind: "timestamp", group: "Lifecycle", help: "Milliseconds since the Unix epoch. Sessions are sorted by this.", risk: "low", editable: true },
  { key: "time_busy", label: "Busy since", kind: "timestamp", group: "Lifecycle", help: "Set while a turn is running. A stale value can make OpenCode think the session is still working.", risk: "high", editable: true },
  { key: "time_idle", label: "Idle since", kind: "timestamp", group: "Lifecycle", help: "Last time the session became idle.", risk: "medium", editable: true },
  { key: "time_viewed", label: "Viewed at", kind: "timestamp", group: "Lifecycle", help: "Last time the session was opened in the UI.", risk: "low", editable: true },
  { key: "time_compacting", label: "Compacting since", kind: "timestamp", group: "Lifecycle", help: "Set while context compaction is running.", risk: "high", editable: true },
  { key: "time_archived", label: "Archived at", kind: "timestamp", group: "Lifecycle", help: "Non-null hides the session from normal lists. This is the safe alternative to deleting.", risk: "medium", editable: true },
  { key: "time_suspended", label: "Suspended at", kind: "timestamp", group: "Lifecycle", help: "Set when OpenCode suspends a background session.", risk: "medium", editable: true },
  { key: "idle_outcome", label: "Idle outcome", kind: "text", group: "Lifecycle", help: "Recorded reason a turn ended, for example succeeded or cancelled.", risk: "medium", editable: true },
  { key: "resume_attempts", label: "Resume attempts", kind: "int", group: "Lifecycle", help: "How many times OpenCode tried to resume this session.", risk: "low", editable: true, min: 0 },
];

export const SESSION_FIELD_MAP = new Map(SESSION_FIELDS.map((f) => [f.key, f]));

export const SESSION_GROUPS = [
  "Identity",
  "Location",
  "Relationships",
  "Model",
  "Accounting",
  "Summary",
  "Lifecycle",
  "Sharing",
  "Advanced",
];

export const PROJECT_FIELDS: FieldMeta[] = [
  t("name", "Project name", "Display name for every session in this project.", "low"),
  { key: "worktree", label: "Worktree", kind: "path", group: "Location", help: "Root folder for this project. Changing it affects every session that belongs to the project.", risk: "high", editable: true },
  { key: "vcs", label: "VCS", kind: "text", group: "Location", help: "Version control system marker, usually git. Informational.", risk: "medium", editable: true },
  { key: "icon_color", label: "Icon color", kind: "text", group: "Appearance", help: "CSS color used for the project icon, for example #e05a33.", risk: "low", editable: true },
  { key: "icon_url", label: "Icon URL", kind: "text", group: "Appearance", help: "Remote icon URL.", risk: "low", editable: true },
  { key: "icon_url_override", label: "Icon override URL", kind: "text", group: "Appearance", help: "User override for the icon URL.", risk: "low", editable: true },
  { key: "sandboxes", label: "Sandboxes", kind: "json", group: "Advanced", help: "JSON describing sandbox configuration. Shape depends on the OpenCode version.", risk: "high", editable: true },
  { key: "commands", label: "Commands", kind: "json", group: "Advanced", help: "Project command definitions. Invalid JSON blocks the write.", risk: "high", editable: true },
  { key: "time_active", label: "Active at", kind: "timestamp", group: "Lifecycle", help: "Milliseconds since the Unix epoch. Used for project ordering.", risk: "low", editable: true },
  { key: "time_archived", label: "Archived at", kind: "timestamp", group: "Lifecycle", help: "Non-null archives the whole project and its sessions in the UI.", risk: "medium", editable: true },
];

export const MESSAGE_TYPES = [
  "user",
  "assistant",
  "system",
  "synthetic",
  "compaction",
  "idle",
  "model-switched",
  "location-switched",
] as const;

export const PART_TYPES = [
  "text",
  "reasoning",
  "tool",
  "file",
  "snapshot",
  "patch",
  "step-start",
  "step-finish",
  "agent",
  "subtask",
] as const;

export const TOOL_STATUSES = ["pending", "running", "completed", "error"] as const;

export const MESSAGE_TYPE_LABEL: Record<string, string> = {
  user: "You",
  assistant: "Assistant",
  system: "System",
  synthetic: "Synthetic",
  compaction: "Compaction",
  idle: "Idle",
  "model-switched": "Model changed",
  "location-switched": "Location changed",
};

export const PART_TYPE_LABEL: Record<string, string> = {
  text: "Text",
  reasoning: "Reasoning",
  tool: "Tool call",
  file: "File",
  snapshot: "Snapshot",
  patch: "Patch",
  "step-start": "Step start",
  "step-finish": "Step finish",
  agent: "Agent",
  subtask: "Subtask",
};
