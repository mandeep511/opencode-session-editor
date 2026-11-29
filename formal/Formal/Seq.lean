/-
  Recast formal layer — two-phase sequence allocation.

  Model of the message/sequence part of `src/server/draft.ts`:

    const seqMap = new Map(rows.map(r => [r.seq, r.id]));
    // Two-phase sequence handling: free every old seq first, so swapping two
    // messages does not look like a collision while the swap is half-applied.
    for (const op of deleteOps)           seqMap.delete(op.message.seq);
    for (const pending of pendingUpdates) seqMap.delete(pending.current.seq);
    for (const pending of pendingUpdates) {
      const collision = seqMap.get(pending.after.seq);
      if (collision) issue(...);
      else seqMap.set(pending.after.seq, pending.after.id);
    }

  The model keeps the two phases explicit:

  * `freeSeqs ids m`  — phase 1: remove the seq entries of every message that is
    being reassigned (and of deleted messages);
  * `alloc m seq id`  — phase 2: take `seq` if `collides m seq` is false.

  The point of the proof is the swap case: with the naive one-phase check, the
  second allocation sees the first message's old seq and reports a false
  collision; freeing first removes both old seqs, so the swap succeeds.

  Message bodies/parts are not modelled — only `(id, seq)`.
-/
import Formal.Ops

namespace Recast

/-- `seqMap` from `planDraft`: `(seq, message id)` pairs. -/
abbrev SeqMap := List (Nat × Nat)

/-- Is `seq` already taken?  (`seqMap.get(seq)` in the TS code.) -/
def collides (m : SeqMap) (seq : Nat) : Bool :=
  m.any (fun p => p.1 == seq)

/-- Phase 1: free the sequence numbers of the messages named in `ids`. -/
def freeSeqs (ids : List Nat) (m : SeqMap) : SeqMap :=
  m.filter (fun p => !ids.contains p.2)

/-- Phase 2: allocate `seq` to `id` when it is free. -/
def alloc (m : SeqMap) (seq id : Nat) : Option SeqMap :=
  if collides m seq then none else some ((seq, id) :: m)

/-- The seq the plan wants for message `id` (`targets.find?` in the planner). -/
def target? (targets : List (Nat × Nat)) (id : Nat) : Option Nat :=
  match targets.find? (fun p => p.1 == id) with
  | some p => some p.2
  | none => none

/-- `target?` only returns sequences that appear in the plan. -/
theorem target?_mem {targets : List (Nat × Nat)} {id q : Nat}
    (h : target? targets id = some q) : (id, q) ∈ targets := by
  unfold target? at h
  split at h
  · rename_i p hp
    obtain ⟨p1, p2⟩ := p
    simp only [Option.some.injEq] at h
    have hmem : (p1, p2) ∈ targets := List.mem_of_find?_eq_some hp
    have hid : p1 = id := by
      have := List.find?_some hp
      simpa using this
    subst h
    subst hid
    exact hmem
  · exact absurd h (by simp)

/-- The row-level effect of the plan on a message list. -/
def planSeqs (targets : List (Nat × Nat)) : List Msg → List Msg
  | [] => []
  | m :: rest => { m with seq := (target? targets m.id).getD m.seq } :: planSeqs targets rest

/-! ## Positivity -/

/-- **`seqs_positive`**: planning never turns a positive sequence number into
zero.  `draftMessageSchema` requires `seq` to be positive and `validateMessage`
re-checks it; this is the algebraic half of that check. -/
theorem planSeqs_positive (targets : List (Nat × Nat)) (msgs : List Msg)
    (hmsgs : ∀ m ∈ msgs, 0 < m.seq) (htgt : ∀ p ∈ targets, 0 < p.2) :
    ∀ m ∈ planSeqs targets msgs, 0 < m.seq := by
  induction msgs with
  | nil => intro m hm; simp [planSeqs] at hm
  | cons x rest ih =>
      intro m hm
      have hx : 0 < x.seq := hmsgs x (by simp)
      have hrest : ∀ y ∈ rest, 0 < y.seq := fun y hy => hmsgs y (by simp [hy])
      obtain ⟨k, v⟩ := x
      simp only [planSeqs] at hm
      rcases List.mem_cons.mp hm with hm | hm
      · subst hm
        cases ht : target? targets k with
        | none =>
            simp only [Option.getD_none]
            exact hx
        | some q =>
            simp only [Option.getD_some]
            have hmem : (k, q) ∈ targets := target?_mem ht
            exact htgt (k, q) hmem
      · exact ih hrest m hm

/-- Planning never renumbers ids. -/
theorem planSeqs_ids (targets : List (Nat × Nat)) (msgs : List Msg) :
    (planSeqs targets msgs).map (fun m => m.id) = msgs.map (fun m => m.id) := by
  induction msgs with
  | nil => rfl
  | cons x rest ih =>
      obtain ⟨k, v⟩ := x
      simp only [planSeqs, List.map_cons, ih]

/-! ## The two-phase swap -/

/-- Without freeing, a straight swap of two sequences is reported as a
collision: message `b`'s planned seq `2` is still in the map because message
`a` has not been freed yet. -/
theorem swap_naive_collision (a b : Nat) :
    collides [(1, a), (2, b)] 2 = true := rfl

/-- Freeing both old seqs empties the map, because both messages are being
reassigned.  This is the entire reason phase 1 exists. -/
theorem swap_freed_empty (a b : Nat) :
    freeSeqs [a, b] [(1, a), (2, b)] = [] := by
  rw [freeSeqs, List.filter_eq_nil_iff]
  intro p hp
  rcases List.mem_cons.mp hp with rfl | hp
  · simp
  · rcases List.mem_cons.mp hp with rfl | hp
    · simp
    · simp at hp

/-- After freeing, the check for seq `2` is negative: no false collision. -/
theorem swap_freed_no_collision (a b : Nat) :
    collides (freeSeqs [a, b] [(1, a), (2, b)]) 2 = false := by
  rw [swap_freed_empty]
  rfl

/-- Phase 2 for the swap, part 1: seq `2` is free after phase 1. -/
theorem swap_first_alloc (a b : Nat) :
    alloc (freeSeqs [a, b] [(1, a), (2, b)]) 2 a = some [(2, a)] := by
  rw [swap_freed_empty]
  rfl

/-- Phase 2 for the swap, part 2: seq `1` is still free after allocating `2`. -/
theorem swap_second_alloc (a b : Nat) :
    alloc [(2, a)] 1 b = some [(1, b), (2, a)] := rfl

/-- **The two-phase swap succeeds.**  Both allocations pass, producing the
swapped map.  This is the case the TS comment calls out. -/
theorem swap_alloc_both (a b : Nat) :
    (alloc (freeSeqs [a, b] [(1, a), (2, b)]) 2 a).bind (fun m => alloc m 1 b) =
      some [(1, b), (2, a)] := by
  rw [swap_first_alloc]
  exact swap_second_alloc a b

/-- The plan for a two-message swap, concretely: messages 10 and 20 exchange
seqs 1 and 2. -/
def swapTargets : List (Nat × Nat) := [(10, 2), (20, 1)]

def swapMessages : List Msg := [⟨10, 1⟩, ⟨20, 2⟩]

/-- The swap is applied to the right rows: message 10 gets seq 2, message 20
gets seq 1. -/
theorem swap_result :
    (planSeqs swapTargets swapMessages).map (fun m => m.seq) = [2, 1] := by
  decide

/-- **`no_duplicate_seqs` after the swap.**  After planning, the two messages
hold distinct sequence numbers — the pathological case the two-phase code was
written for. -/
theorem no_duplicate_seqs_after_swap :
    ((planSeqs swapTargets swapMessages).map (fun m => m.seq)).Nodup := by
  rw [swap_result]
  simp [List.nodup_cons]

/-! ## Allocations keep the seq map injective -/

/-- The seq map's keys are the sequence numbers; injective means each seq is used
by at most one message. -/
def NodupKeys (m : SeqMap) : Prop := (m.map (fun p => p.1)).Nodup

/-- A negative `collides` check really means `seq` is unused. -/
theorem collides_eq_false {m : SeqMap} {seq : Nat} (h : collides m seq = false) :
    ∀ p ∈ m, p.1 ≠ seq := by
  intro p hp heq
  have htrue : collides m seq = true := by
    unfold collides
    exact List.any_eq_true.mpr ⟨p, hp, by simp [heq]⟩
  rw [htrue] at h
  exact Bool.noConfusion h

/-- **Allocating a free sequence keeps the map injective**: the check `collides`
in phase 2 is exactly what preserves `NodupKeys`. -/
theorem alloc_cons_nodupKeys (m : SeqMap) (seq id : Nat) (h : NodupKeys m)
    (hfree : collides m seq = false) : NodupKeys ((seq, id) :: m) := by
  unfold NodupKeys at *
  simp only [List.map_cons]
  rw [List.nodup_cons]
  refine ⟨?_, h⟩
  intro hmem
  rw [List.mem_map] at hmem
  obtain ⟨p, hp, hfst⟩ := hmem
  exact collides_eq_false hfree p hp hfst

/-- Freeing sequence numbers cannot introduce duplicates. -/
theorem freeSeqs_nodupKeys (ids : List Nat) (m : SeqMap) (h : NodupKeys m) :
    NodupKeys (freeSeqs ids m) := by
  unfold NodupKeys freeSeqs
  exact (List.filter_sublist.map (fun p : Nat × Nat => p.1)).nodup h

end Recast
