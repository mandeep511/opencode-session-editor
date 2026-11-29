import fs from "node:fs";
import type {
  InstructionEntry,
  InstructionState,
  Issue,
  Json,
  MessageDetail,
  Part,
  Project,
  Session,
} from "../shared/types";
import { MESSAGE_TYPES, PART_TYPES, TOOL_STATUSES } from "../shared/fields";
import { isNetworkPath } from "./config";

const SLUG_PATTERN = /^[a-z0-9][a-z0-9-]*$/;
const HEX_COLOR = /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/;
const ABSOLUTE_PATH = /^(?:[A-Za-z]:[\\/]|\\\\[^\\/]|[\\/])/;

/**
 * A path stored by OpenCode may come from another operating system than the one
 * running Recast. Judge the stored string, not the current host's path parser.
 */
export function isAbsoluteStoredPath(value: string): boolean {
  return ABSOLUTE_PATH.test(value);
}

export function issue(
  id: string,
  severity: Issue["severity"],
  pathName: string,
  title: string,
  detail: string,
  fix?: string,
  source: Issue["source"] = "session",
): Issue {
  return { id, severity, path: pathName, title, detail, fix, source };
}

function isPlainObject(value: unknown): value is Record<string, Json> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Human-readable scalar for issue text; never String(object) -> [object Object]. */
function describeValue(value: unknown): string {
  if (typeof value === "string") return value;
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  if (value === null) return "null";
  return JSON.stringify(value) ?? "an unsupported value";
}

export function validatePath(
  value: string,
  pathName: string,
  label: string,
  options: { mustExist?: boolean; id?: string } = {},
): Issue[] {
  const issues: Issue[] = [];
  if (!value.trim()) {
    issues.push(issue(options.id ?? `path.${pathName}`, "warning", pathName, `${label} is empty`, "OpenCode resolves relative tool paths against this value. An empty value usually means the folder is unknown or deleted.", `Set ${label.toLowerCase()} to an absolute folder path.`));
    return issues;
  }
  if (!isAbsoluteStoredPath(value)) {
    issues.push(issue(options.id ?? `path.${pathName}`, "error", pathName, `${label} must be absolute`, `"${value}" is relative. OpenCode stores absolute folders, and a relative value makes tool paths depend on wherever the process started.`, "Use a full path such as C:\\Projects\\my-repo."));
  }
  if (isNetworkPath(value)) {
    issues.push(issue(options.id ?? `path.${pathName}`, "warning", pathName, `${label} is on a network share`, "Network paths are slower and can disappear between turns. Some tools also refuse them.", "Prefer a local folder when possible."));
  }
  if (value.length > 1000) {
    issues.push(issue(options.id ?? `path.${pathName}`, "warning", pathName, `${label} is unusually long`, "Paths over 1000 characters can exceed Windows path limits when OpenCode appends filenames.", "Shorten the folder path."));
  }
  if (options.mustExist !== false && isAbsoluteStoredPath(value)) {
    try {
      const stats = fs.statSync(value);
      if (!stats.isDirectory()) {
        issues.push(issue(options.id ?? `path.${pathName}`, "error", pathName, `${label} is not a folder`, "The path exists but points at a file. OpenCode expects a directory here.", "Choose a folder, or create it first."));
      }
    } catch {
      issues.push(issue(options.id ?? `path.${pathName}`, "warning", pathName, `${label} does not exist on this machine`, "The session will still open, but tools that use this folder will fail until it exists.", "Create the folder or point the session at a folder that exists."));
    }
  }
  return issues;
}

export function validateJsonShape(value: Json | null, pathName: string, label: string): Issue[] {
  // JSON validity is guaranteed by the request parser; this checks usability.
  if (value === null) return [];
  try {
    const text = JSON.stringify(value);
    if (text && text.length > 4 * 1024 * 1024) {
      return [issue(`json.size.${pathName}`, "warning", pathName, `${label} is very large`, `This value is ${(text.length / 1024 / 1024).toFixed(1)} MB. Large metadata slows every session load and can be rejected by integrations.`, "Remove unused keys.")];
    }
  } catch {
    return [issue(`json.invalid.${pathName}`, "error", pathName, `${label} cannot be serialised`, "The value contains something JSON cannot represent.", "Replace it with plain JSON values.")];
  }
  return [];
}

export function validateSessionValues(
  session: Session,
  options: { projectExists: boolean; parentExists?: boolean; sessionCountBySlug?: number; projectCount?: number },
): Issue[] {
  const issues: Issue[] = [];
  const add = (
    args: [string, Issue["severity"], string, string, string, string?],
    source?: Issue["source"],
  ) => issues.push(issue(args[0], args[1], args[2], args[3], args[4], args[5], source));

  if (!session.title || !session.title.trim()) {
    add(["session.title.empty", "warning", "session.title", "Session has no title", "Untitled sessions are hard to find in the session list. OpenCode allows it, but it is rarely what you want.", "Give the session a short, specific title."]);
  } else if (session.title.length > 200) {
    add(["session.title.long", "warning", "session.title", "Title is long", `${session.title.length} characters. The session list truncates around 60 characters, so the useful part may be hidden.`, "Keep the title under about 80 characters."]);
  }
  // Control characters are exactly what this check exists to find.
  // eslint-disable-next-line no-control-regex
  if (session.title && /[\u0000-\u001f]/.test(session.title)) {
    add(["session.title.control", "error", "session.title", "Title contains control characters", "Control characters can break terminal output and JSON export.", "Remove tabs, newlines, and other control characters."]);
  }

  if (!session.slug.trim()) {
    add(["session.slug.empty", "error", "session.slug", "Slug is required", "OpenCode stores the slug in links and file names; an empty slug can break both.", "Use lowercase letters, digits and hyphens."]);
  } else if (!SLUG_PATTERN.test(session.slug)) {
    add(["session.slug.invalid", "error", "session.slug", "Slug has unsupported characters", "Slugs must start with a letter or digit and contain only lowercase letters, digits and hyphens.", "Example: my-session-2."]);
  } else if (session.slug.length > 120) {
    add(["session.slug.long", "warning", "session.slug", "Slug is very long", "Long slugs can exceed filename limits when combined with a folder path.", "Shorten the slug."]);
  }
  if (options.sessionCountBySlug && options.sessionCountBySlug > 1) {
    add(["session.slug.duplicate", "warning", "session.slug", "Another session uses this slug", "OpenCode does not enforce unique slugs, but two sessions with the same slug are easy to confuse in links and exports.", "Make the slug unique inside this project."]);
  }

  issues.push(...validatePath(session.directory, "session.directory", "Working directory", { id: "session.directory" }));
  if (session.path) {
    issues.push(...validatePath(session.path, "session.path", "Storage path", { id: "session.path", mustExist: false }));
  }

  if (!options.projectExists) {
    add(["session.project.missing", "error", "session.project_id", "Project does not exist", "The session points at a project id that is not in the project table. OpenCode needs this link.", "Choose an existing project."], "session");
  }
  if (session.parent_id) {
    if (session.parent_id === session.id) {
      add(["session.parent.self", "error", "session.parent_id", "A session cannot be its own parent", "This creates a cycle that hangs subagent listing.", "Clear the parent or choose a different session."]);
    } else if (options.parentExists === false) {
      add(["session.parent.missing", "error", "session.parent_id", "Parent session does not exist", "The referenced parent is not in the database.", "Clear the parent id."]);
    }
  }
  if (session.fork_session_id === session.id) {
    add(["session.fork.self", "warning", "session.fork_session_id", "Session is marked as forked from itself", "This is informational, but self-references confuse fork trees.", "Clear the fork id."]);
  }

  if (!session.agent || !session.agent.trim()) {
    add(["session.agent.empty", "warning", "session.agent", "No default agent", "OpenCode falls back to its configured default. That is usually fine, but explicit is clearer.", "Set build, plan, or leave it as is."]);
  }

  if (session.model !== null) {
    if (!isPlainObject(session.model)) {
      add(["session.model.shape", "error", "session.model", "Model must be a JSON object", 'Expected an object such as {"providerID":"opencode","id":"gpt-5"}.', "Replace the value with an object."]);
    } else {
      const provider = session.model.providerID;
      const id = session.model.id ?? session.model.modelID;
      if (typeof provider !== "string" || !provider) {
        add(["session.model.provider", "error", "session.model", "Model is missing providerID", "OpenCode routes requests by provider; without it the next turn can fail.", 'Add "providerID":"<provider>".']);
      }
      if (typeof id !== "string" || !id) {
        add(["session.model.id", "warning", "session.model", "Model is missing an id", "OpenCode will fall back to the provider default model.", 'Add "id":"<model>".']);
      }
      if ("variant" in session.model && typeof session.model.variant !== "string") {
        add(["session.model.variant", "warning", "session.model", "Model variant is not a string", "Variants such as high or low are strings.", "Use a string, or remove the key."]);
      }
    }
    issues.push(...validateJsonShape(session.model, "session.model", "Model"));
  }

  if (session.permission !== null) {
    if (!Array.isArray(session.permission)) {
      add(["session.permission.shape", "error", "session.permission", "Permissions must be an array", 'Expected [{"action":"shell","resource":"*","effect":"allow"}].', "Wrap the rules in an array."]);
    } else {
      session.permission.forEach((rule, index) => {
        if (!isPlainObject(rule)) {
          add([`session.permission.${index}`, "warning", `session.permission.${index}`, "Permission rule is not an object", "Unreadable rules are ignored by OpenCode.", "Use an object with action, resource and effect."]);
          return;
        }
        for (const key of ["action", "resource"]) {
          if (typeof rule[key] !== "string" || !String(rule[key]).trim()) {
            add([`session.permission.${index}.${key}`, "warning", `session.permission.${index}.${key}`, `Rule is missing ${key}`, "A rule without an action or resource cannot match anything.", `Add a ${key}.`]);
          }
        }
        if (rule.effect !== "allow" && rule.effect !== "deny" && rule.effect !== "ask") {
          add([`session.permission.${index}.effect`, "warning", `session.permission.${index}.effect`, "Unknown permission effect", 'Expected "allow", "deny" or "ask". Other values are ignored by OpenCode.', "Pick one of the three effects."]);
        }
      });
    }
    issues.push(...validateJsonShape(session.permission, "session.permission", "Permissions"));
  }

  const numeric: [keyof Session, string, number | null][] = [
    ["cost", "Cost", 0],
    ["tokens_input", "Input tokens", 0],
    ["tokens_output", "Output tokens", 0],
    ["tokens_reasoning", "Reasoning tokens", 0],
    ["tokens_cache_read", "Cache read tokens", 0],
    ["tokens_cache_write", "Cache write tokens", 0],
    ["summary_additions", "Summary additions", 0],
    ["summary_deletions", "Summary deletions", 0],
    ["summary_files", "Summary files", 0],
    ["resume_attempts", "Resume attempts", 0],
  ];
  for (const [key, label, min] of numeric) {
    const value = session[key] as unknown;
    if (value === null) continue;
    if (typeof value !== "number" || !Number.isFinite(value)) {
      add([`session.${key}.number`, "error", `session.${key}`, `${label} must be a number`, "The database stores this as a number.", "Enter a number."]);
    } else if (min !== null && value < min) {
      add([`session.${key}.negative`, "error", `session.${key}`, `${label} cannot be negative`, "Negative counters make totals and cost summaries nonsensical.", `Use ${min} or more.`]);
    }
  }

  if (session.time_created > session.time_updated) {
    add(["session.time.order", "warning", "session.time_updated", "Updated time is before created time", "This usually means a timestamp edit went wrong. Session lists may sort strangely.", "Make updated at equal to or later than created at."]);
  }
  for (const [key, label] of [
    ["time_busy", "Busy since"], ["time_idle", "Idle since"], ["time_viewed", "Viewed at"],
    ["time_compacting", "Compacting since"], ["time_archived", "Archived at"], ["time_suspended", "Suspended at"],
  ] as [keyof Session, string][]) {
    const value = session[key];
    if (value !== null && (typeof value !== "number" || !Number.isFinite(value) || value < 0)) {
      add([`session.${key}.invalid`, "error", `session.${key}`, `${label} is not a valid timestamp`, "Use milliseconds since the Unix epoch, or null.", "Clear the value or enter a timestamp."]);
    }
  }
  if (session.time_busy !== null && session.time_idle !== null && session.time_busy > session.time_idle) {
    add(["session.busy.stale", "warning", "session.time_busy", "Busy marker is newer than the last idle marker", "OpenCode may think a turn is still running. Clearing the busy marker usually fixes a stuck session.", "Clear Busy since."]);
  }

  return issues;
}

export function validateProjectValues(project: Project, directories: { directory: string }[], sessionCount: number): Issue[] {
  const issues: Issue[] = [];
  const add = (
    args: [string, Issue["severity"], string, string, string, string?],
    source?: Issue["source"],
  ) => issues.push(issue(args[0], args[1], args[2], args[3], args[4], args[5], source));

  if (project.worktree) {
    issues.push(...validatePath(project.worktree, "project.worktree", "Project worktree", { id: "project.worktree" }));
  } else {
    add(["project.worktree.empty", "error", "project.worktree", "Project worktree is required", "OpenCode uses it as the root for every session in the project.", "Set an absolute folder path."]);
  }
  if (project.icon_color && !HEX_COLOR.test(project.icon_color)) {
    add(["project.icon_color.invalid", "warning", "project.icon_color", "Icon color is not a hex color", 'Expected a CSS hex color such as #e05a33.', "Use a hex value, or clear the field."]);
  }
  if (project.commands !== null) {
    if (!isPlainObject(project.commands) && !Array.isArray(project.commands)) {
      add(["project.commands.shape", "warning", "project.commands", "Commands has an unexpected shape", "OpenCode expects an object or array of command definitions.", "Check the raw JSON against the OpenCode docs."]);
    }
    issues.push(...validateJsonShape(project.commands, "project.commands", "Commands"));
  }
  issues.push(...validateJsonShape(project.sandboxes, "project.sandboxes", "Sandboxes"));

  if (sessionCount > 1) {
    issues.push(issue("project.shared", "info", "project.worktree", `This project is shared by ${sessionCount} sessions`, "Changing the worktree or archiving the project affects every one of those sessions.", "Only change project-wide values when that is intended.", "project"));
  }

  const seen = new Set<string>();
  directories.forEach((entry, index) => {
    const pathName = `project.directories.${index}`;
    if (!entry.directory || !isAbsoluteStoredPath(entry.directory)) {
      add([`project.directory.${index}.absolute`, "error", pathName, "Project directory must be absolute", "Relative directories resolve differently for every process.", "Use a full path."], "project");
    }
    const key = entry.directory.toLowerCase();
    if (seen.has(key)) {
      add([`project.directory.${index}.duplicate`, "warning", pathName, "Duplicate project directory", "The same folder is registered twice.", "Remove the duplicate."], "project");
    }
    seen.add(key);
  });
  return issues;
}

export function validateMessage(
  message: MessageDetail,
  allSeqs: Map<number, string>,
  options: { isNew: boolean; sessionId: string },
): Issue[] {
  const issues: Issue[] = [];
  const base = `messages.${message.id}`;
  const add = (
    args: [string, Issue["severity"], string, string, string, string?],
    source?: Issue["source"],
  ) => issues.push(issue(args[0], args[1], args[2], args[3], args[4], args[5], source));

  if (!message.id.startsWith("msg_")) {
    add([`${base}.id`, "error", `${base}.id`, "Message id has an unexpected prefix", "OpenCode message ids start with msg_.", "Use a generated id."], "message");
  }
  if (!Number.isInteger(message.seq) || message.seq <= 0) {
    add([`${base}.seq`, "error", `${base}.seq`, "Sequence number must be a positive integer", "Message order is determined by seq inside the session.", "Use a positive whole number."], "message");
  } else {
    const existing = allSeqs.get(message.seq);
    if (existing && existing !== message.id) {
      add([`${base}.seq.duplicate`, "error", `${base}.seq`, "Sequence number is already used", `Message ${existing} already has seq ${message.seq}. The database enforces uniqueness, so this write would fail.`, "Choose another seq or delete the other message."], "message");
    }
  }
  if (!Number.isFinite(message.time_created) || message.time_created < 0) {
    add([`${base}.time_created`, "error", `${base}.time_created`, "Created time is invalid", "Use milliseconds since the Unix epoch.", "Correct the timestamp."], "message");
  }
  if (!Number.isFinite(message.time_updated) || message.time_updated < 0) {
    add([`${base}.time_updated`, "error", `${base}.time_updated`, "Updated time is invalid", "Use milliseconds since the Unix epoch.", "Correct the timestamp."], "message");
  }
  if (message.time_updated < message.time_created) {
    add([`${base}.time_order`, "warning", `${base}.time_updated`, "Updated time is before created time", "Message lists may sort strangely.", "Make updated at later than created at."], "message");
  }
  if (!MESSAGE_TYPES.includes(message.type as (typeof MESSAGE_TYPES)[number])) {
    add([`${base}.type.unknown`, "warning", `${base}.type`, "Unfamiliar message type", `"${message.type}" is not in the known set. OpenCode usually ignores unknown message types, but it may also hide the message.`, "Keep the original type unless you know the target version supports the new one."], "message");
  }

  const data = message.data;
  if (!isPlainObject(data)) {
    add([`${base}.data.shape`, "error", `${base}.data`, "Message data must be a JSON object", "OpenCode expects fields such as time, text, agent and model inside an object.", "Restore the original object shape."], "message");
  } else {
    const time = data.time;
    if (time !== undefined && time !== null) {
      if (!isPlainObject(time)) {
        add([`${base}.data.time`, "warning", `${base}.data.time`, "data.time is not an object", "OpenCode reads data.time.created for display ordering.", 'Use {"created": 1720000000000}.'], "message");
      } else if (time.created !== undefined && Number(time.created) !== message.time_created) {
        add([`${base}.data.time.created`, "warning", `${base}.data.time.created`, "Created time differs from the row timestamp", `data.time.created is ${describeValue(time.created)}, but the row column is ${message.time_created}. OpenCode reads both in different places.`, "Keep the two values equal."], "message");
      }
    }
    if (message.type === "user") {
      if (typeof data.text !== "string") {
        add([`${base}.data.text`, "warning", `${base}.data.text`, "User message has no text field", "OpenCode renders user turns from data.text.", "Add a text string."], "message");
      } else if (!data.text.trim()) {
        add([`${base}.data.text.empty`, "warning", `${base}.data.text`, "User message text is empty", "An empty turn is valid but rarely useful.", "Write the message you want the model to receive."], "message");
      }
      const metadata = data.metadata;
      if (isPlainObject(metadata) && metadata.displayText !== undefined) {
        if (typeof metadata.displayText !== "string") {
          add([`${base}.data.metadata.displayText`, "warning", `${base}.data.metadata.displayText`, "displayText must be a string", "The UI falls back to data.text if this is malformed.", "Use a string or remove it."], "message");
        } else if (typeof data.text === "string" && metadata.displayText !== data.text) {
          add([`${base}.data.metadata.displayText.mismatch`, "info", `${base}.data.metadata.displayText`, "Display text differs from message text", "OpenCode may show the displayText while sending text to the model. This is intentional in some flows, but easy to forget after an edit.", "Keep them equal unless you want different visible and sent text."], "message");
        }
      }
    }
    if (message.type === "assistant") {
      if (data.content !== undefined && !Array.isArray(data.content)) {
        add([`${base}.data.content`, "warning", `${base}.data.content`, "Assistant content is not an array", "Older OpenCode versions store rendered content here; newer versions use session_part.", "Usually an empty array is safest."], "message");
      }
      invalidCounter(data, "cost", `${base}.data.cost`, "Cost", issues);
      if (isPlainObject(data.tokens)) {
        for (const key of ["input", "output", "reasoning"]) {
          invalidCounter(data.tokens, key, `${base}.data.tokens.${key}`, `Token ${key}`, issues);
        }
      }
    }
    if (["system", "synthetic"].includes(message.type)) {
      if (typeof data.text !== "string") {
        add([`${base}.data.text`, "error", `${base}.data.text`, "Text is required for this message type", `${message.type} messages render from data.text.`, "Add the text string."], "message");
      }
    }
    if (message.type === "compaction") {
      if (typeof data.summary !== "string" || !data.summary.trim()) {
        add([`${base}.data.summary`, "warning", `${base}.data.summary`, "Compaction has no summary", "The summary is the compacted history the model sees instead of the old turns.", "Add the summary text."], "message");
      }
    }
    if (message.type === "idle" && data.outcome !== undefined && typeof data.outcome !== "string") {
      add([`${base}.data.outcome`, "warning", `${base}.data.outcome`, "Idle outcome must be a string", "OpenCode records reasons such as succeeded or cancelled.", "Use a string."], "message");
    }
  }

  const ordinals = new Set<number>();
  message.parts.forEach((part) => {
    const pathName = `${base}.parts.${part.ordinal}`;
    if (!Number.isInteger(part.ordinal) || part.ordinal < 0) {
      add([`${pathName}.ordinal`, "error", `${pathName}.ordinal`, "Part ordinal must be zero or more", "Parts are ordered by ordinal inside a message.", "Reindex the parts from zero."], "part");
    }
    if (ordinals.has(part.ordinal)) {
      add([`${pathName}.duplicate`, "error", `${pathName}.ordinal`, "Duplicate part ordinal", "Two parts in this message have the same ordinal; the database enforces uniqueness.", "Reindex the parts."], "part");
    }
    ordinals.add(part.ordinal);
    issues.push(...validatePart(part, message.id));
  });
  const maxOrdinal = Math.max(-1, ...message.parts.map((part) => part.ordinal));
  if (maxOrdinal >= 0 && message.parts.length !== maxOrdinal + 1) {
    add([`${base}.ordinals.gap`, "info", `${base}.parts`, "Part ordinals are not contiguous", "OpenCode sorts by ordinal, so gaps work, but some exports assume 0..n-1.", "Optional: reindex the parts from zero."], "part");
  }
  if (options.isNew && message.parts.length === 0 && message.type === "user") {
    add([`${base}.parts.empty`, "info", `${base}.id`, "New message has no parts", "Text is stored in data.text; parts are optional for user messages.", "Leave as is."], "message");
  }
  return issues;
}

function invalidCounter(
  obj: Record<string, Json>,
  key: string,
  pathName: string,
  label: string,
  issues: Issue[],
): void {
  const value = obj[key];
  if (value === undefined || value === null) return;
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0) {
    issues.push(issue(`${pathName}.invalid`, "error", pathName, `${label} is invalid`, "Expected a non-negative number.", "Correct the value."));
  }
}

export function validatePart(part: Part, messageId: string): Issue[] {
  const issues: Issue[] = [];
  const base = `messages.${messageId}.parts.${part.ordinal}`;
  const add = (
    args: [string, Issue["severity"], string, string, string, string?],
    source?: Issue["source"],
  ) => issues.push(issue(args[0], args[1], args[2], args[3], args[4], args[5], source));
  if (!PART_TYPES.includes(part.type as (typeof PART_TYPES)[number])) {
    add([`${base}.type.unknown`, "warning", `${base}.type`, "Unfamiliar part type", `"${part.type}" is not in the known set. Unknown parts are preserved but may not render.`, "Keep the original type unless you know it is supported."], "part");
  }
  if (!isPlainObject(part.data)) {
    add([`${base}.data.shape`, "error", `${base}.data`, "Part data must be a JSON object", "OpenCode stores part fields in data.", "Restore the object shape."], "part");
    return issues;
  }
  if (isPlainObject(part.data) && typeof part.data.type === "string" && part.data.type !== part.type) {
    add([`${base}.data.type`, "warning", `${base}.data.type`, "Part type and data.type disagree", `The row says "${part.type}" but data.type says "${part.data.type}".`, "Make both values match."], "part");
  }
  if (part.type === "text" || part.type === "reasoning") {
    if (typeof part.data.text !== "string") {
      add([`${base}.data.text`, "error", `${base}.data.text`, "Text part needs a text field", "OpenCode renders text and reasoning from data.text.", "Add the text string."], "part");
    }
  }
  if (part.type === "tool") {
    if (typeof part.data.name !== "string" || !part.data.name.trim()) {
      add([`${base}.data.name`, "error", `${base}.data.name`, "Tool part has no tool name", "The tool name decides how the call is executed or displayed.", "Add the original tool name."], "part");
    }
    if (typeof part.data.id !== "string" || !part.data.id) {
      add([`${base}.data.id`, "warning", `${base}.data.id`, "Tool part has no call id", "OpenCode pairs tool results with calls by id.", "Copy the original call id."], "part");
    } else if (part.call_id && part.data.id !== part.call_id) {
      add([`${base}.call_id.mismatch`, "error", `${base}.call_id`, "call_id and data.id disagree", `The part column is ${part.call_id}, data.id is ${part.data.id}.`, "Make them identical."], "part");
    }
    const state = part.data.state;
    if (!isPlainObject(state)) {
      add([`${base}.data.state`, "error", `${base}.data.state`, "Tool part has no state object", "Tool input and output live in data.state.", "Restore the state object."], "part");
    } else {
      if (typeof state.status !== "string" || !TOOL_STATUSES.includes(state.status as (typeof TOOL_STATUSES)[number])) {
        add([`${base}.data.state.status`, "warning", `${base}.data.state.status`, "Unknown tool status", 'Expected pending, running, completed or error.', "Pick one of the four statuses."], "part");
      }
      if (state.input !== undefined && !isPlainObject(state.input) && !Array.isArray(state.input)) {
        add([`${base}.data.state.input`, "warning", `${base}.data.state.input`, "Tool input is not an object", "Tool calls receive their arguments as an object.", "Restore the input object."], "part");
      }
      if (state.content !== undefined && !Array.isArray(state.content)) {
        add([`${base}.data.state.content`, "warning", `${base}.data.state.content`, "Tool content is not an array", "Tool output is stored as an array of content blocks.", "Restore the array."], "part");
      }
      if (state.status === "running") {
        add([`${base}.data.state.running`, "warning", `${base}.data.state.status`, "Tool call is marked running", "A saved tool call should normally be completed or error. Leaving it running can make the UI spin forever.", "Set the status to completed or error."], "part");
      }
    }
  }
  return issues;
}

export function validateInstructions(instructions: {
  entries: InstructionEntry[];
  state: InstructionState | null;
}): Issue[] {
  const issues: Issue[] = [];
  const seen = new Set<string>();
  instructions.entries.forEach((entry, index) => {
    const pathName = `instructions.entries.${index}`;
    if (!entry.key.trim()) {
      issues.push(issue(`${pathName}.key`, "error", `${pathName}.key`, "Instruction key is empty", "Keys identify instruction blobs.", "Use the original key."));
    }
    if (seen.has(entry.key)) {
      issues.push(issue(`${pathName}.duplicate`, "error", `${pathName}.key`, "Duplicate instruction key", "The database enforces one row per key.", "Remove the duplicate."));
    }
    seen.add(entry.key);
    if (entry.value !== null) issues.push(...validateJsonShape(entry.value, `${pathName}.value`, "Instruction value"));
    if (entry.time_created > entry.time_updated) {
      issues.push(issue(`${pathName}.time`, "warning", `${pathName}.time_updated`, "Instruction updated before it was created", "Inconsistent timestamps confuse the instruction cache.", "Fix the timestamps."));
    }
  });
  if (instructions.state) {
    if (!Number.isInteger(instructions.state.epoch_start) || instructions.state.epoch_start < 0) {
      issues.push(issue("instructions.epoch", "error", "instructions.state.epoch_start", "Epoch start must be a whole number", "It records the sequence where the current instruction epoch began.", "Use a non-negative integer."));
    }
    if (!Number.isInteger(instructions.state.through_seq) || instructions.state.through_seq < 0) {
      issues.push(issue("instructions.through", "error", "instructions.state.through_seq", "Through-seq must be a whole number", "It records how far instructions have been applied.", "Use a non-negative integer."));
    }
    for (const key of ["initial_values", "current_values"] as const) {
      const value = instructions.state[key];
      if (!isPlainObject(value)) {
        issues.push(issue(`instructions.${key}.shape`, "warning", `instructions.state.${key}`, `${key} is not an object`, "OpenCode expects a key-to-hash map here.", "Restore the object."));
      }
    }
    const initial = instructions.state.initial_values;
    const current = instructions.state.current_values;
    if (isPlainObject(initial) && isPlainObject(current)) {
      const missing = Object.keys(initial).filter((key) => !(key in current));
      if (missing.length > 0) {
        issues.push(issue("instructions.current.missing", "warning", "instructions.state.current_values", "Current instruction map is missing keys", `Missing: ${missing.join(", ")}. OpenCode may treat these as removed.`, "Copy the missing keys from initial_values."));
      }
    }
  }
  return issues;
}
