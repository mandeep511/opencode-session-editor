import type { DraftMessage, Json } from "../src/shared/types";
import { copyEditsForStage, editsEquivalent, type Edits } from "../src/web/edits";
import { sameJson } from "../src/web/format";

/**
 * Measures the edit-staging hot path. Every keystroke in a message editor used
 * to deep-clone the entire edit set and stable-stringify it to decide whether
 * anything changed. The current path copies only the maps/array and compares
 * them by reference, so cost is independent of JSON payload size.
 */

const MESSAGE_COUNT = 500;
const PAYLOAD = "x".repeat(2_000);

function makeDraft(index: number): DraftMessage {
  const data: Json = { text: `${PAYLOAD}-${index}`, metadata: { index, nested: { a: 1, b: [1, 2, 3] } } };
  return {
    id: `msg_${index}`,
    client_key: `msg_${index}`,
    type: "assistant",
    seq: index + 1,
    time_created: 1_700_000_000_000 + index,
    time_updated: 1_700_000_000_000 + index,
    data,
    parts: [
      { ordinal: 0, type: "text", call_id: null, time_created: index, time_updated: index, data: { text: PAYLOAD.slice(0, 1000) } },
      { ordinal: 1, type: "reasoning", call_id: null, time_created: index, time_updated: index, data: { text: PAYLOAD.slice(0, 800) } },
    ],
  };
}

function makeEdits(): Edits {
  const messages: Record<string, DraftMessage> = {};
  for (let index = 0; index < MESSAGE_COUNT; index += 1) messages[`msg_${index}`] = makeDraft(index);
  return {
    session: { title: "Benchmark", metadata: { a: 1 } },
    project: { name: "Bench" },
    directories: null,
    instructions: null,
    messages,
    deleted: [],
  };
}

function oldStage(edits: Edits, id: string, value: string): Edits {
  const next = structuredClone(edits);
  next.messages[id] = { ...next.messages[id]!, data: { ...(next.messages[id]!.data as Record<string, Json>), text: value } };
  if (sameJson(next, edits)) return edits;
  return next;
}

function newStage(edits: Edits, id: string, value: string): Edits {
  const next = copyEditsForStage(edits);
  next.messages[id] = { ...next.messages[id]!, data: { ...(next.messages[id]!.data as Record<string, Json>), text: value } };
  if (editsEquivalent(next, edits)) return edits;
  return next;
}

function measure(name: string, iterations: number, fn: (index: number) => void): void {
  for (let index = 0; index < 5; index += 1) fn(index);
  const values: number[] = [];
  for (let index = 0; index < iterations; index += 1) {
    const started = performance.now();
    fn(index);
    values.push(performance.now() - started);
  }
  const sorted = [...values].sort((a, b) => a - b);
  const at = (fraction: number): number => sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * fraction))] ?? 0;
  console.log(`  ${name.padEnd(36)} p50 ${at(0.5).toFixed(2)}ms  p95 ${at(0.95).toFixed(2)}ms`);
}

const base = makeEdits();
console.log(`edit set: ${MESSAGE_COUNT} drafts, ~${(JSON.stringify(base).length / 1024 / 1024).toFixed(1)} MB serialised`);
measure("old: clone + stable stringify", 100, (index) => { oldStage(base, "msg_250", `changed-${index}`); });
measure("new: copy-on-write + reference eq", 100, (index) => { newStage(base, "msg_250", `changed-${index}`); });

const oldTimes: number[] = [];
const newTimes: number[] = [];
for (let index = 0; index < 30; index += 1) {
  let started = performance.now();
  oldStage(base, "msg_250", `changed-${index}`);
  oldTimes.push(performance.now() - started);
  started = performance.now();
  newStage(base, "msg_250", `changed-${index}`);
  newTimes.push(performance.now() - started);
}
const oldP50 = oldTimes.sort((a, b) => a - b)[15] ?? 1;
const newP50 = newTimes.sort((a, b) => a - b)[15] ?? 1;
const speedup = oldP50 / newP50;
console.log("");
console.log(`staging speedup: ${speedup.toFixed(1)}× (${oldP50.toFixed(2)}ms → ${newP50.toFixed(2)}ms)`);
if (speedup < 10) {
  console.error("The copy-on-write staging path is no longer an order of magnitude faster; inspect stageEdits.");
  process.exitCode = 1;
}
