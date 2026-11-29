import assert from "node:assert/strict";
import type { SessionListItem } from "../src/shared/types";
import { sortProjects, sortSessions } from "../src/web/sort";

function session(
  id: string,
  overrides: Partial<SessionListItem> = {},
): SessionListItem {
  return {
    id,
    title: null,
    slug: id,
    directory: "/tmp/project",
    project_id: "p1",
    project_name: null,
    project_worktree: "/tmp/project",
    parent_id: null,
    message_count: 0,
    cost: 0,
    time_created: 0,
    time_updated: 0,
    time_archived: null,
    agent: null,
    model: null,
    busy: false,
    ...overrides,
  };
}

const newest = session("ses_newest", { title: "Zebra notes", time_updated: 300, time_created: 30, message_count: 4 });
const oldest = session("ses_oldest", { title: "alpha notes", time_updated: 100, time_created: 10, message_count: 9 });
const middle = session("ses_middle", { title: "Beta notes", time_updated: 200, time_created: 20, message_count: 4 });
const untitled = session("ses_untitled", { title: null, time_updated: 400, time_created: 40 });
const list = [middle, newest, oldest, untitled];
const original = list.map((entry) => entry.id);

assert.deepEqual(
  sortSessions(list, "updated").map((entry) => entry.id),
  ["ses_untitled", "ses_newest", "ses_middle", "ses_oldest"],
  "last updated sorts newest first",
);
assert.deepEqual(
  sortSessions(list, "title").map((entry) => entry.title ?? "Untitled session"),
  ["alpha notes", "Beta notes", "Untitled session", "Zebra notes"],
  "title sorts case-insensitively",
);
assert.deepEqual(
  sortSessions(list, "created").map((entry) => entry.id),
  ["ses_untitled", "ses_newest", "ses_middle", "ses_oldest"],
  "created sorts newest first",
);
assert.deepEqual(
  sortSessions(list, "messages").map((entry) => entry.id),
  ["ses_oldest", "ses_newest", "ses_middle", "ses_untitled"],
  "message count sorts highest first, with recency as the tie-breaker",
);
assert.deepEqual(list.map((entry) => entry.id), original, "sorting does not mutate the input array");

const groups = [
  { label: "gallery-app", updated: 50, sessions: [session("a")] },
  { label: "beep", updated: 300, sessions: [session("b"), session("c"), session("d")] },
  { label: "Alpha", updated: 100, sessions: [session("e"), session("f")] },
];
const groupOrder = (sort: "name" | "recent" | "sessions"): string[] =>
  sortProjects(groups, sort).map((group) => group.label);

assert.deepEqual(groupOrder("name"), ["Alpha", "beep", "gallery-app"], "folders sort A–Z by label");
assert.deepEqual(groupOrder("recent"), ["beep", "Alpha", "gallery-app"], "folders sort by latest activity");
assert.deepEqual(groupOrder("sessions"), ["beep", "Alpha", "gallery-app"], "folders sort by session count");
assert.deepEqual(groups.map((group) => group.label), ["gallery-app", "beep", "Alpha"], "folder sorting does not mutate the input");

console.info("  ok   session sorts are deterministic and non-mutating");
console.info("  ok   folder sorts cover name, activity and session count");
