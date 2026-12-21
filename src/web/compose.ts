import type { DraftMessage, DraftPart, Json } from "../shared/types";

export type ComposeRole = "user" | "assistant" | "system" | "synthetic";

export type ComposeToolStatus = "completed" | "error" | "pending";

export type ComposeBlock =
  | { id: string; kind: "thinking"; text: string }
  | { id: string; kind: "reply"; text: string }
  | {
      id: string;
      kind: "tool";
      name: string;
      status: ComposeToolStatus;
      input: Json;
      output: string;
      callId?: string;
    };

export interface ComposeAssistantMeta {
  agent: string;
  providerID: string;
  modelID: string;
  variant: string;
}

export interface ComposeInput {
  role: ComposeRole;
  text: string;
  blocks: ComposeBlock[];
  assistant: ComposeAssistantMeta;
}

export interface ComposeRoleMeta {
  id: ComposeRole;
  label: string;
  lede: string;
  placeholder: string;
}

export const COMPOSE_ROLES: ComposeRoleMeta[] = [
  {
    id: "user",
    label: "You",
    lede: "A turn from you. The model reads data.text.",
    placeholder: "Write the message exactly as the model should receive it.",
  },
  {
    id: "assistant",
    label: "Assistant",
    lede: "A reply built from ordered blocks: thinking, text, and tool calls.",
    placeholder: "",
  },
  {
    id: "system",
    label: "System",
    lede: "Instructions or context injected as a system message.",
    placeholder: "Write the system instructions or context.",
  },
  {
    id: "synthetic",
    label: "Synthetic",
    lede: "Background output or injected context, shown as a quiet event.",
    placeholder: "Write the synthetic context or background output.",
  },
];

export const EMPTY_ASSISTANT_META: ComposeAssistantMeta = {
  agent: "",
  providerID: "",
  modelID: "",
  variant: "",
};

let localSequence = 0;

function localId(prefix: string): string {
  localSequence += 1;
  return `${prefix}_${Date.now().toString(36)}_${localSequence}`;
}

export function newComposeBlock(kind: ComposeBlock["kind"]): ComposeBlock {
  const id = localId("blk");
  if (kind === "thinking") return { id, kind, text: "" };
  if (kind === "reply") return { id, kind, text: "" };
  return { id, kind, name: "", status: "completed", input: {}, output: "" };
}

export function isComposeRole(value: string): value is ComposeRole {
  return value === "user" || value === "assistant" || value === "system" || value === "synthetic";
}

/** A block is ready when it would produce a meaningful part. */
export function blockReady(block: ComposeBlock): boolean {
  if (block.kind === "thinking" || block.kind === "reply") return block.text.trim().length > 0;
  return block.name.trim().length > 0;
}

/**
 * Turn the composer state into the exact message row and parts OpenCode stores.
 * The shapes mirror real rows: user turns keep data.text + metadata.displayText,
 * system and synthetic turns keep data.text, and assistant turns hold ordered
 * reasoning, text and tool parts with a tool state object.
 */
export function buildComposedMessage(input: ComposeInput, now: number, clientKey: string): DraftMessage {
  if (input.role !== "assistant") {
    const data: Record<string, Json> = { time: { created: now }, text: input.text };
    if (input.role === "user") data.metadata = { displayText: input.text };
    return {
      id: null,
      client_key: clientKey,
      type: input.role,
      seq: null,
      time_created: now,
      time_updated: now,
      data,
      parts: [],
    };
  }

  const parts: DraftPart[] = [];
  for (const block of input.blocks) {
    if (block.kind === "thinking" || block.kind === "reply") {
      if (!block.text.trim()) continue;
      const type = block.kind === "thinking" ? "reasoning" : "text";
      parts.push({
        ordinal: parts.length,
        type,
        call_id: null,
        time_created: now,
        time_updated: now,
        data: { type, text: block.text },
      });
      continue;
    }
    const name = block.name.trim();
    if (!name) continue;
    const callId = block.callId || localId("call");
    const state: Record<string, Json> = { status: block.status, input: block.input, metadata: {} };
    if (block.status === "completed") {
      state.content = block.output.trim() ? [{ type: "text", text: block.output }] : [];
    } else if (block.status === "error") {
      state.error = { type: "tool.execution", message: block.output.trim() || "Tool call failed" };
    }
    const time: Record<string, Json> = { created: now };
    if (block.status !== "pending") {
      time.ran = now;
      time.completed = now;
    }
    parts.push({
      ordinal: parts.length,
      type: "tool",
      call_id: callId,
      time_created: now,
      time_updated: now,
      data: {
        type: "tool",
        id: callId,
        name,
        executed: false,
        state,
        time,
      },
    });
  }

  const meta = input.assistant;
  const model: Record<string, Json> = {};
  if (meta.providerID.trim()) model.providerID = meta.providerID.trim();
  if (meta.modelID.trim()) model.id = meta.modelID.trim();
  if (meta.variant.trim()) model.variant = meta.variant.trim();
  const data: Record<string, Json> = {
    time: { created: now, completed: now },
    content: [],
    finish: "stop",
    cost: 0,
    tokens: { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } },
  };
  if (meta.agent.trim()) data.agent = meta.agent.trim();
  if (Object.keys(model).length > 0) data.model = model;

  return {
    id: null,
    client_key: clientKey,
    type: "assistant",
    seq: null,
    time_created: now,
    time_updated: now,
    data,
    parts,
  };
}

/** Rebuild composer state from a staged new-message draft so it can be edited. */
export function composeInputFromDraft(draft: DraftMessage): ComposeInput {
  const data = asObject(draft.data);
  const role = isComposeRole(draft.type) ? draft.type : "user";
  if (role !== "assistant") {
    return {
      role,
      text: typeof data.text === "string" ? data.text : "",
      blocks: [],
      assistant: { ...EMPTY_ASSISTANT_META },
    };
  }

  const blocks: ComposeBlock[] = [];
  for (const part of draft.parts) {
    const partData = asObject(part.data);
    if (part.type === "reasoning" || part.type === "text") {
      blocks.push({
        id: localId("blk"),
        kind: part.type === "reasoning" ? "thinking" : "reply",
        text: typeof partData.text === "string" ? partData.text : "",
      });
    } else if (part.type === "tool") {
      const state = asObject(partData.state);
      const status: ComposeToolStatus =
        state.status === "error" || state.status === "pending" ? state.status : "completed";
      blocks.push({
        id: localId("blk"),
        kind: "tool",
        name: typeof partData.name === "string" ? partData.name : "",
        status,
        input: state.input ?? {},
        output: status === "error" ? toolErrorText(state.error) : toolOutputText(state),
        callId: typeof partData.id === "string" ? partData.id : part.call_id ?? undefined,
      });
    }
  }

  const model = asObject(data.model);
  return {
    role,
    text: "",
    blocks,
    assistant: {
      agent: typeof data.agent === "string" ? data.agent : "",
      providerID: typeof model.providerID === "string" ? model.providerID : "",
      modelID: typeof model.id === "string" ? model.id : "",
      variant: typeof model.variant === "string" ? model.variant : "",
    },
  };
}

function asObject(value: unknown): Record<string, Json> {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, Json>) : {};
}

function toolOutputText(state: Record<string, Json>): string {
  if (Array.isArray(state.content)) {
    const text = state.content
      .map((entry) => {
        const block = asObject(entry);
        return typeof block.text === "string" ? block.text : null;
      })
      .filter((entry): entry is string => entry !== null)
      .join("\n");
    if (text) return text;
  }
  return typeof state.output === "string" ? state.output : "";
}

function toolErrorText(error: Json | undefined): string {
  if (typeof error === "string") return error;
  const object = asObject(error);
  return typeof object.message === "string" ? object.message : "";
}
