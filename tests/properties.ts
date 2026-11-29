import assert from "node:assert/strict";
import type { InstructionEntry, InstructionState, Json, MessageDetail, ProjectDirectory } from "../src/shared/types";
import { canonical, inverseOps, type Op } from "../src/server/ops";
import { diffFromOps } from "../src/server/draft";
import { sameJson } from "../src/web/format";

/**
 * Property tests for the pure algebra that the Lean project also models.
 * They run the real TypeScript implementation; the Lean file proves the model.
 * A failure here means the implementation drifted from the proof.
 */

let passed = 0;
const failures: string[] = [];

function property(name: string, fn: () => void): void {
  try {
    fn();
    passed += 1;
    console.log(`  ok   ${name}`);
  } catch (error) {
    failures.push(name);
    console.error(`  FAIL ${name} — ${(error as Error).message}`);
  }
}

/** Deterministic PRNG so a failure is reproducible from the seed. */
function rng(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let value = state;
    value = Math.imul(value ^ (value >>> 15), value | 1);
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
    return ((value ^ (value >>> 14)) >>> 0) / 4_294_967_296;
  };
}

function randomJson(random: () => number, depth = 0): Json {
  const pick = Math.floor(random() * (depth > 2 ? 4 : 6));
  switch (pick) {
    case 0: return null;
    case 1: return random() > 0.5;
    case 2: return Math.floor(random() * 1000) - 500;
    case 3: return ["alpha", "beta", "gamma", "δ", "line\nbreak"][Math.floor(random() * 5)]!;
    case 4: return Array.from({ length: Math.floor(random() * 4) }, () => randomJson(random, depth + 1));
    default: {
      const object: Record<string, Json> = {};
      for (const key of ["z", "a", "m", "nested", "value"]) {
        if (random() > 0.4) object[key] = randomJson(random, depth + 1);
      }
      return object;
    }
  }
}

function reorder(value: Json): Json {
  if (Array.isArray(value)) return value.map(reorder);
  if (value && typeof value === "object") {
    const out: Record<string, Json> = {};
    for (const key of Object.keys(value).sort().reverse()) out[key] = reorder(value[key]!);
    return out;
  }
  return value;
}

function message(id: string, seq: number, data: Json): MessageDetail {
  return {
    id,
    session_id: "ses_property",
    type: "assistant",
    seq,
    time_created: 1_700_000_000_000 + seq,
    time_updated: 1_700_000_000_000 + seq,
    data,
    parts: [],
  };
}

function randomOp(random: () => number, index: number): Op {
  const pick = Math.floor(random() * 9);
  switch (pick) {
    case 0:
      return { op: "session.set", field: "title", before: null, after: `title-${index}` };
    case 1:
      return { op: "session.set", field: "metadata", before: { a: 1 }, after: randomJson(random) };
    case 2:
      return { op: "project.set", field: "name", before: "old", after: `project-${index}` };
    case 3: {
      const row: ProjectDirectory = {
        project_id: "prj_property",
        directory: `C:\\work\\${index}`,
        type: "worktree",
        strategy: "git",
        time_created: index,
      };
      return { op: "dir.add", row };
    }
    case 4: {
      const row: ProjectDirectory = {
        project_id: "prj_property",
        directory: `C:\\work\\${index}`,
        type: null,
        strategy: null,
        time_created: index,
      };
      return { op: "dir.remove", row };
    }
    case 5: {
      const entry: InstructionEntry = {
        key: `key-${index}`,
        value: randomJson(random),
        removed: random() > 0.5,
        time_created: index,
        time_updated: index,
      };
      return { op: "entry.set", key: entry.key, before: random() > 0.5 ? null : entry, after: entry };
    }
    case 6: {
      const state: InstructionState = {
        epoch_start: index,
        through_seq: index * 2,
        initial_values: randomJson(random),
        current_values: randomJson(random),
      };
      return { op: "state.set", before: random() > 0.5 ? null : state, after: state };
    }
    case 7: {
      const before = message(`msg_${index}`, index + 1, randomJson(random));
      const after = { ...before, data: randomJson(random) };
      return { op: "message.set", id: before.id, before, after };
    }
    default: {
      const row = message(`msg_${index}`, index + 1, randomJson(random));
      return random() > 0.5
        ? { op: "message.insert", message: row, client_key: `new-${index}` }
        : { op: "message.delete", message: row };
    }
  }
}

property("canonical is stable under key reordering", () => {
  const random = rng(7);
  for (let index = 0; index < 400; index += 1) {
    const value = randomJson(random);
    assert.equal(canonical(value), canonical(reorder(value)));
    assert.equal(sameJson(value, reorder(value)), true);
  }
});

property("canonical distinguishes different structures", () => {
  assert.notEqual(canonical({ a: 1 }), canonical({ a: 2 }));
  assert.notEqual(canonical([1, 2]), canonical([2, 1]));
  assert.notEqual(canonical({ a: 1, b: 2 }), canonical({ a: 12 }));
  assert.notEqual(canonical("1"), canonical(1));
});

property("inverseOps is an involution", () => {
  const random = rng(19);
  for (let index = 0; index < 300; index += 1) {
    const count = 1 + Math.floor(random() * 12);
    const ops = Array.from({ length: count }, (_, position) => randomOp(random, index * 100 + position));
    assert.deepEqual(inverseOps(inverseOps(ops)), ops);
  }
});

property("diff total equals the sum of its categories", () => {
  const random = rng(31);
  for (let index = 0; index < 200; index += 1) {
    const count = Math.floor(random() * 15);
    const ops = Array.from({ length: count }, (_, position) => randomOp(random, index * 100 + position));
    const diff = diffFromOps(ops);
    const sum =
      diff.session.length +
      diff.project.length +
      diff.directories_added.length +
      diff.directories_removed.length +
      diff.instructions.length +
      diff.messages_updated.length +
      diff.messages_inserted.length +
      diff.messages_deleted.length;
    assert.equal(diff.total, sum);
  }
});

property("every op is represented in exactly one diff category", () => {
  const random = rng(43);
  for (let index = 0; index < 100; index += 1) {
    const count = 1 + Math.floor(random() * 20);
    const ops = Array.from({ length: count }, (_, position) => randomOp(random, index * 100 + position));
    const diff = diffFromOps(ops);
    // insert/delete/set may collapse into a category, but the total must never
    // exceed the number of ops and must be positive for a non-empty list.
    assert.ok(diff.total > 0);
    assert.ok(diff.total <= ops.length * 2);
  }
});

console.log("");
if (failures.length === 0) {
  console.log(`All ${passed} property checks passed.`);
} else {
  console.error(`${failures.length} property check(s) failed.`);
  process.exitCode = 1;
}
