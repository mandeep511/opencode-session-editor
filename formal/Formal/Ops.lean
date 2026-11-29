/-
  Recast formal layer — edit operations and their inverses.

  Model of `src/server/ops.ts`:

    type Op =
      | { op: "session.set"; field; before; after }
      | { op: "project.set"; field; before; after }
      | { op: "dir.add"; row }        / { op: "dir.remove"; row }
      | { op: "entry.set"; key; before; after }
      | { op: "state.set"; before; after }
      | { op: "message.set"; id; before; after }
      | { op: "message.insert"; message } / { op: "message.delete"; message }

    inverseOps(ops)  // reverse the list, swap before/after, flip add/remove
    applyOps(db, sessionId, ops)

  Abstraction choices (documented in `docs/FORMAL.md`):

  * The database state is a record of *functions* (`String → Option JVal` for
    session/project/instruction fields, `String → Bool` for the directory set,
    `Nat → Option Msg` for messages).  This makes "the row after the write" a
    pointwise `upd`, so inversion is proved field by field.  A SQL table with a
    primary key behaves the same way; constraints, triggers, transaction
    rollback and SQLite type affinity are **not** modelled.
  * `message.insert`/`message.delete` are upserts/deletes by `id`, matching the
    primary key on `session_message(id)`.
  * Nothing about ordering of rows, React state, or the HTTP layer.
-/
import Formal.Canon

namespace Recast

/-! ## A pointwise map update -/

/-- Overwrite the `a` entry of a function with `b`.  This is the pure shape of
`UPDATE ... SET field = ?` keyed by a primary key. -/
def upd {α : Type} {β : Type} [DecidableEq α] (f : α → β) (a : α) (b : β) : α → β :=
  fun x => if x = a then b else f x

@[simp] theorem upd_same {α β : Type} [DecidableEq α] (f : α → β) (a : α) (b : β) :
    upd f a b a = b := by
  simp [upd]

theorem upd_noteq {α β : Type} [DecidableEq α] (f : α → β) {a x : α} (b : β)
    (h : x ≠ a) : upd f a b x = f x := by
  simp [upd, h]

/-- Updating the same key twice keeps only the last value. -/
theorem upd_upd {α β : Type} [DecidableEq α] (f : α → β) (a : α) (b c : β) :
    upd (upd f a b) a c = upd f a c := by
  funext x
  by_cases hx : x = a <;> simp [upd, hx]

/-- A write that stores the value already there is the identity. -/
theorem upd_eq_self {α β : Type} [DecidableEq α] {f : α → β} {a : α} {b : β}
    (h : f a = b) : upd f a b = f := by
  funext x
  by_cases hx : x = a
  · subst hx
    simp [upd, h]
  · simp [upd, hx]

/-! ## State -/

/-- A message row.  Only the fields the sequence allocator needs are modelled. -/
structure Msg where
  id : Nat
  seq : Nat
  deriving Repr

/-- The slice of one session that the edit planner can write.  Every component is
a function keyed by the column name (or message id), so `applyOp` is an `upd`. -/
structure State where
  session : String → Option JVal
  project : String → Option JVal
  entries : String → Option JVal
  instr : Option JVal
  dirs : String → Bool
  messages : Nat → Option Msg

/-- The all-empty state (an empty session). -/
def State.empty : State where
  session := fun _ => none
  project := fun _ => none
  entries := fun _ => none
  instr := none
  dirs := fun _ => false
  messages := fun _ => none

/-! ## Operations -/

/-- The `Op` union of `ops.ts`.  `before`/`after` are the payloads the inverses
swap. -/
inductive Op where
  | sessionSet (field : String) (before after : Option JVal)
  | projectSet (field : String) (before after : Option JVal)
  | dirAdd (dir : String)
  | dirRemove (dir : String)
  | entrySet (key : String) (before after : Option JVal)
  | stateSet (before after : Option JVal)
  | messageSet (id : Nat) (before after : Msg)
  | messageInsert (m : Msg)
  | messageDelete (m : Msg)
  deriving Repr

/-- `applyOps` for one operation. -/
def applyOp (op : Op) (s : State) : State :=
  match op with
  | .sessionSet f _ a => { s with session := upd s.session f a }
  | .projectSet f _ a => { s with project := upd s.project f a }
  | .dirAdd d => { s with dirs := upd s.dirs d true }
  | .dirRemove d => { s with dirs := upd s.dirs d false }
  | .entrySet k _ a => { s with entries := upd s.entries k a }
  | .stateSet _ a => { s with instr := a }
  | .messageSet id _ a => { s with messages := upd s.messages id (some a) }
  | .messageInsert m => { s with messages := upd s.messages m.id (some m) }
  | .messageDelete m => { s with messages := upd s.messages m.id none }

/-- `inverseOps` for one operation: swap `before`/`after`, flip add/remove and
insert/delete. -/
def inverseOp : Op → Op
  | .sessionSet f b a => .sessionSet f a b
  | .projectSet f b a => .projectSet f a b
  | .dirAdd d => .dirRemove d
  | .dirRemove d => .dirAdd d
  | .entrySet k b a => .entrySet k a b
  | .stateSet b a => .stateSet a b
  | .messageSet id b a => .messageSet id a b
  | .messageInsert m => .messageDelete m
  | .messageDelete m => .messageInsert m

/-- `inverseOps` for a whole write: reverse the order and invert each op. -/
def inverse (ops : List Op) : List Op :=
  ops.reverse.map inverseOp

/-! ## Applying a write -/

/-- Sequential application, left to right (like the loop in `applyOps`). -/
def apply : List Op → State → State
  | [], s => s
  | op :: rest, s => apply rest (applyOp op s)

@[simp] theorem apply_nil (s : State) : apply [] s = s := rfl

@[simp] theorem apply_cons (op : Op) (rest : List Op) (s : State) :
    apply (op :: rest) s = apply rest (applyOp op s) := rfl

theorem apply_append (a b : List Op) (s : State) :
    apply (a ++ b) s = apply b (apply a s) := by
  induction a generalizing s with
  | nil => rfl
  | cons op rest ih =>
      simp only [List.cons_append, apply_cons]
      exact ih (applyOp op s)

/-- What an op expects to find before it runs: the value its `before` payload
recorded.  `planDraft` builds ops from a fresh read of the database, so this is
exactly what the planner guarantees (and what `opsMatchCurrent` re-checks before
restoring history). -/
def BeforeMatches (s : State) : Op → Prop
  | .sessionSet f b _ => s.session f = b
  | .projectSet f b _ => s.project f = b
  | .dirAdd d => s.dirs d = false
  | .dirRemove d => s.dirs d = true
  | .entrySet k b _ => s.entries k = b
  | .stateSet b _ => s.instr = b
  | .messageSet id b _ => s.messages id = some b
  | .messageInsert m => s.messages m.id = none
  | .messageDelete m => s.messages m.id = some m

/-- A write is *consistent* with a state when every op's `before` payload matches
the state it is applied to, op by op. -/
def Consistent (s : State) : List Op → Prop
  | [] => True
  | op :: rest => BeforeMatches s op ∧ Consistent (applyOp op s) rest

/-! ## Inversion -/

@[simp] theorem inverseOp_involutive (op : Op) : inverseOp (inverseOp op) = op := by
  cases op <;> rfl

/-- **`inverseOps` is an involution.** Running `inverseOps` twice gives back the
original write, so an inverse patch can itself be inverted (this is what the
history/undo path relies on). -/
theorem inverse_involutive (ops : List Op) : inverse (inverse ops) = ops := by
  unfold inverse
  rw [List.map_reverse, List.map_map]
  have hfun : (inverseOp ∘ inverseOp) = (fun x => x) := by
    funext x
    exact inverseOp_involutive x
  rw [hfun]
  simp

/-- **One op round-trips** when its `before` payload matches the state. -/
theorem applyOp_inverse (s : State) (op : Op) (h : BeforeMatches s op) :
    applyOp (inverseOp op) (applyOp op s) = s := by
  cases op with
  | sessionSet f b a =>
      have hb : s.session f = b := h
      simp only [applyOp, inverseOp, upd_upd, upd_eq_self hb]
  | projectSet f b a =>
      have hb : s.project f = b := h
      simp only [applyOp, inverseOp, upd_upd, upd_eq_self hb]
  | dirAdd d =>
      have hd : s.dirs d = false := h
      simp only [applyOp, inverseOp, upd_upd, upd_eq_self hd]
  | dirRemove d =>
      have hd : s.dirs d = true := h
      simp only [applyOp, inverseOp, upd_upd, upd_eq_self hd]
  | entrySet k b a =>
      have hb : s.entries k = b := h
      simp only [applyOp, inverseOp, upd_upd, upd_eq_self hb]
  | stateSet b a =>
      have hb : s.instr = b := h
      subst hb
      simp only [applyOp, inverseOp]
  | messageSet id b a =>
      have hb : s.messages id = some b := h
      simp only [applyOp, inverseOp, upd_upd, upd_eq_self hb]
  | messageInsert m =>
      have hm : s.messages m.id = none := h
      simp only [applyOp, inverseOp, upd_upd, upd_eq_self hm]
  | messageDelete m =>
      have hm : s.messages m.id = some m := h
      simp only [applyOp, inverseOp, upd_upd, upd_eq_self hm]

/-- `inverse` distributes over cons from the right: inverting `op :: rest` is
inverting `rest` first, then applying `inverseOp op`. -/
theorem inverse_cons (op : Op) (rest : List Op) :
    inverse (op :: rest) = inverse rest ++ [inverseOp op] := by
  simp [inverse, List.reverse_cons, List.map_append]

/-- **Undo of a write.** If every op recorded the value it overwrote, applying the
inverse write to the result gives back the original state.  This is the algebraic
content of `inverseOps`; the SQLite transaction and the row-count checks in
`verifyOps` are outside this model. -/
theorem apply_inverse (s : State) (ops : List Op) (h : Consistent s ops) :
    apply (inverse ops) (apply ops s) = s := by
  induction ops generalizing s with
  | nil => rfl
  | cons op rest ih =>
      obtain ⟨h1, h2⟩ := h
      rw [inverse_cons, apply_append]
      simp only [apply_cons]
      rw [ih (applyOp op s) h2]
      exact applyOp_inverse s op h1

/-- A single-op write can be undone. -/
theorem apply_inverse_singleton (s : State) (op : Op) (h : BeforeMatches s op) :
    apply (inverse [op]) (apply [op] s) = s := by
  refine apply_inverse s [op] ⟨h, trivial⟩

end Recast
