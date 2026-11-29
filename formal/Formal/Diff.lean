/-
  Recast formal layer — the diff summary.

  Model of `buildDiff` in `src/server/draft.ts`:

    const summary = {
      session: [], project: [],
      directories_added: [], directories_removed: [],
      instructions: [], messages_updated: [], messages_inserted: [],
      messages_deleted: [], total: 0,
    };
    for (const op of ops) { switch (op.op) { ... push one label ... } }
    summary.total = summary.session.length + ... (eight categories)

  We prove:

  * `total_eq_sum`        — `total` really is the sum of the eight list lengths;
  * `total_merge`         — per-category counts add when two diffs are merged;
  * `buildDiff_append`    — the diff of `xs ++ ys` is the merge of the diffs;
  * `total_buildDiff_append` — the count of a concatenated write is the sum of the
    counts of its parts.

  The labels are `String`s here; in TS some categories carry structured objects
  (`{ id, label, fields }`).  Only the list lengths matter for `total`, so the
  payload is abstracted to a `String`.
-/
import Formal.Ops

namespace Recast

/-- The eight categories of `DiffSummary`, each holding one label per op. -/
structure Diff where
  session : List String := []
  project : List String := []
  directoriesAdded : List String := []
  directoriesRemoved : List String := []
  instructions : List String := []
  messagesUpdated : List String := []
  messagesInserted : List String := []
  messagesDeleted : List String := []
  deriving Repr

/-- The empty summary (`total = 0`). -/
def Diff.empty : Diff := {}

/-- Merge two summaries category by category.  This is what appending two writes
does to their diffs. -/
def merge (a b : Diff) : Diff where
  session := a.session ++ b.session
  project := a.project ++ b.project
  directoriesAdded := a.directoriesAdded ++ b.directoriesAdded
  directoriesRemoved := a.directoriesRemoved ++ b.directoriesRemoved
  instructions := a.instructions ++ b.instructions
  messagesUpdated := a.messagesUpdated ++ b.messagesUpdated
  messagesInserted := a.messagesInserted ++ b.messagesInserted
  messagesDeleted := a.messagesDeleted ++ b.messagesDeleted

/-- The eight lists, in the order `total` adds them. -/
def categories (d : Diff) : List (List String) :=
  [d.session, d.project, d.directoriesAdded, d.directoriesRemoved,
   d.instructions, d.messagesUpdated, d.messagesInserted, d.messagesDeleted]

/-- `summary.total`: the fold of the eight category lengths. -/
def total (d : Diff) : Nat :=
  (categories d).foldr (fun c acc => c.length + acc) 0

/-- **`total` is the sum of the eight categories.**  (The TS code writes this sum
out by hand; here it is derived from the fold.) -/
theorem total_eq_sum (d : Diff) :
    total d =
      d.session.length + d.project.length + d.directoriesAdded.length +
      d.directoriesRemoved.length + d.instructions.length +
      d.messagesUpdated.length + d.messagesInserted.length +
      d.messagesDeleted.length := by
  simp [total, categories] <;> omega

theorem merge_assoc (a b c : Diff) : merge (merge a b) c = merge a (merge b c) := by
  cases a; cases b; cases c
  simp [merge, List.append_assoc]

@[simp] theorem merge_empty_left (d : Diff) : merge {} d = d := by
  cases d
  rfl

@[simp] theorem merge_empty_right (d : Diff) : merge d {} = d := by
  cases d
  simp [merge]

/-- Counts are additive under merging: this is the invariant the UI shows as
"n changes". -/
theorem total_merge (a b : Diff) : total (merge a b) = total a + total b := by
  simp [total, categories, merge, List.length_append] <;> omega

/-- The summary of a single op: exactly one label, in exactly one category.  This
is the body of the `switch` in `buildDiff`. -/
def diffOf : Op → Diff
  | .sessionSet f _ _ => { session := [f] }
  | .projectSet f _ _ => { project := [f] }
  | .dirAdd d => { directoriesAdded := [d] }
  | .dirRemove d => { directoriesRemoved := [d] }
  | .entrySet k _ _ => { instructions := [k] }
  | .stateSet _ _ => { instructions := ["state"] }
  | .messageSet id _ _ => { messagesUpdated := [toString id] }
  | .messageInsert m => { messagesInserted := [toString m.id] }
  | .messageDelete m => { messagesDeleted := [toString m.id] }

/-- `buildDiff`: fold the per-op summaries. -/
def buildDiff : List Op → Diff
  | [] => {}
  | op :: rest => merge (diffOf op) (buildDiff rest)

/-- **Composition.**  The diff of a concatenated write is the merge of the diffs
of the two parts, so appending ops never loses or duplicates a category entry. -/
theorem buildDiff_append (xs ys : List Op) :
    buildDiff (xs ++ ys) = merge (buildDiff xs) (buildDiff ys) := by
  induction xs with
  | nil => simp [buildDiff]
  | cons op rest ih =>
      simp only [List.cons_append, buildDiff]
      rw [ih, merge_assoc]

theorem buildDiff_singleton (op : Op) : buildDiff [op] = diffOf op := by
  simp [buildDiff]

/-- **The count is additive.**  The number of changes reported for
`xs ++ ys` is the number reported for `xs` plus the number for `ys`. -/
theorem total_buildDiff_append (xs ys : List Op) :
    total (buildDiff (xs ++ ys)) = total (buildDiff xs) + total (buildDiff ys) := by
  rw [buildDiff_append, total_merge]

end Recast
