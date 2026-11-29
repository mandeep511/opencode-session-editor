/-
  Recast formal layer — undo/redo snapshots.

  Model of `undo` / `redo` in `src/web/store.tsx`:

    past: Edits[]; future: Edits[];
    stageEdits: past = [...past.slice(-59), edits]; future = [];
    undo:  previous = past[past.length - 1];
           edits = previous; past = past.slice(0, -1);
           future = [edits, ...future].slice(0, 60);
    redo:  next = future[0];
           edits = next; past = [...past, edits].slice(-60);
           future = future.slice(1);

  The model stores `past` most-recent-first (the reverse of the TS array) so the
  proofs are structural; `push`/`undo`/`redo` are the same operations, and the
  cap of 60 snapshots is not modelled (it only drops the oldest history entry,
  which is why `undo_redo_roundtrip` is stated for a history whose `past` is
  non-empty rather than for an unbounded stack).

  `Edits` is abstract here: every operation is polymorphic in the snapshot type.
-/
namespace Recast

/-- A linear history: previous snapshots (most recent first), the current one,
and redoable ones (next first). -/
structure History (α : Type) where
  past : List α
  present : α
  future : List α

/-- `stageEdits`: a new snapshot becomes present, previous ones go into `past`,
and the redo stack is dropped (an edit forks history). -/
def push {α : Type} (h : History α) (x : α) : History α where
  past := h.present :: h.past
  present := x
  future := []

/-- `undo`: the last past snapshot becomes present and the old present becomes
redoable. -/
def undo {α : Type} : History α → History α
  | ⟨[], p, f⟩ => ⟨[], p, f⟩
  | ⟨a :: as, p, f⟩ => ⟨as, a, p :: f⟩

/-- `redo`: the next future snapshot becomes present and the old present moves
back into the past. -/
def redo {α : Type} : History α → History α
  | ⟨ps, p, []⟩ => ⟨ps, p, []⟩
  | ⟨ps, p, n :: ns⟩ => ⟨p :: ps, n, ns⟩

/-- **`undo_redo_roundtrip`**: undoing then redoing returns the exact history, so
a redo cannot resurrect a stale snapshot once the edit was undone. -/
theorem undo_redo_roundtrip {α : Type} (h : History α) (hp : h.past ≠ []) :
    redo (undo h) = h := by
  cases h with
  | mk past present future =>
      cases past with
      | nil => exact absurd rfl hp
      | cons a as => rfl

/-- **`redo_undo_roundtrip`**: redoing then undoing returns the exact history. -/
theorem redo_undo_roundtrip {α : Type} (h : History α) (hf : h.future ≠ []) :
    undo (redo h) = h := by
  cases h with
  | mk past present future =>
      cases future with
      | nil => exact absurd rfl hf
      | cons n ns => rfl

/-- **`undo_never_loses_present`**: undoing with a non-empty past moves the old
present to the front of the redo stack.  The edit is not discarded — it is one
`redo` away. -/
theorem undo_never_loses_present {α : Type} (h : History α) (hp : h.past ≠ []) :
    (undo h).future = h.present :: h.future := by
  cases h with
  | mk past present future =>
      cases past with
      | nil => exact absurd rfl hp
      | cons a as => rfl

/-- An edit (`stageEdits`) clears the redo stack, matching `future: []`. -/
@[simp] theorem push_clears_future {α : Type} (h : History α) (x : α) :
    (push h x).future = [] := rfl

/-- Staging an edit and undoing it returns the previous snapshot, with the staged
edit available for redo. -/
theorem push_undo {α : Type} (h : History α) (x : α) :
    undo (push h x) = { h with future := [x] } := rfl

/-- Staging, undoing and redoing gets back to exactly the staged history. -/
theorem push_undo_redo {α : Type} (h : History α) (x : α) :
    redo (undo (push h x)) = push h x := by
  rw [push_undo]
  rfl

/-- Undo is the identity at the beginning of history (no past snapshot). -/
theorem undo_empty_past {α : Type} (p : α) (f : List α) :
    undo (⟨[], p, f⟩ : History α) = ⟨[], p, f⟩ := rfl

/-- Redo is the identity when there is nothing to redo. -/
theorem redo_empty_future {α : Type} (ps : List α) (p : α) :
    redo (⟨ps, p, []⟩ : History α) = ⟨ps, p, []⟩ := rfl

end Recast
