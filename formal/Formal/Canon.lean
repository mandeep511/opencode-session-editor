/-
  Recast formal layer — canonical JSON.

  This is the pure-algorithm model of `canonical(value)` in `src/server/ops.ts`:

    const normalize = (input) => {
      if (input === null || number || boolean || string) return input;
      if (Array.isArray(input)) return input.map(normalize);
      if (typeof input === "object") {
        const out = {};
        for (const key of Object.keys(input).sort()) {
          const val = input[key];
          if (val !== undefined) out[key] = normalize(val);
        }
        return out;
      }
      return null;               // undefined / functions / symbols
    };
    return JSON.stringify(normalize(value));

  We model the two halves separately:

  * `norm` reproduces `normalize`: it maps arrays element-wise, drops object
    properties whose value is `undefined`, normalises values, and sorts object
    keys.  Keys are `String`s and the sort order is supplied as a `KeyOrder`
    (JS uses the default string comparison; we keep the order abstract so the
    proofs do not depend on a particular collation).
  * `Renderer` is the `JSON.stringify` analogue.  The only fact the application
    relies on is that rendering is injective on normal forms (see
    `sameCanonical_sound`); that fact is recorded explicitly instead of being
    re-derived from `String`/`Float` printing.

  Nothing here involves SQLite or React.
-/
namespace Recast

/-- A JSON value, plus the `undefined` that JavaScript objects may carry.
`ops.ts` turns `undefined` into `null` in arrays/top level (`normalize` falls
through to `return null`) and drops object properties holding `undefined`. -/
inductive JVal where
  | undef : JVal
  | null : JVal
  | bool : Bool → JVal
  | num : Int → JVal
  | str : String → JVal
  | arr : List JVal → JVal
  | obj : List (String × JVal) → JVal
  deriving Repr

/-- The test `canonical` uses to drop `undefined` object properties.  Kept as a
`Bool` function so no `DecidableEq JVal` instance (which Lean cannot derive for
this nested inductive) is needed anywhere. -/
def JVal.isUndef : JVal → Bool
  | .undef => true
  | _ => false

@[simp] theorem isUndef_undef : JVal.undef.isUndef = true := rfl
@[simp] theorem isUndef_null : JVal.null.isUndef = false := rfl

theorem isUndef_eq_true {v : JVal} (h : v.isUndef = true) : v = .undef := by
  cases v <;> simp [JVal.isUndef] at h ⊢

/-- A total preorder on keys.  `le` is a comparison returning `Bool`, `total`
says two keys are always comparable, `trans` makes it a preorder.  JS's default
string sort satisfies this; we quantify over it so the proofs are independent of
the collation. -/
structure KeyOrder where
  le : String → String → Bool
  total : ∀ a b, le a b = true ∨ le b a = true
  trans : ∀ a b c, le a b = true → le b c = true → le a c = true

/-! ## Object-key sorting (insertion sort, stable) -/

/-- Insert a pair into a key-ordered assoc list; equal keys are inserted before
existing ones, which makes the sort stable. -/
def insert (ord : KeyOrder) (p : String × JVal) :
    List (String × JVal) → List (String × JVal)
  | [] => [p]
  | q :: qs =>
      if ord.le p.1 q.1 = true then p :: q :: qs else q :: insert ord p qs

/-- Insertion sort of an assoc list by key. -/
def isort (ord : KeyOrder) : List (String × JVal) → List (String × JVal)
  | [] => []
  | p :: ps => insert ord p (isort ord ps)

/-- `l` is sorted when every pair of elements, left before right, satisfies the
key order.  This is `List.Pairwise`, which is adjacent-pair based in Lean and
transitively implies the "all later keys are larger" reading. -/
abbrev SortedBy (ord : KeyOrder) (l : List (String × JVal)) : Prop :=
  l.Pairwise (fun a b => ord.le a.1 b.1 = true)

theorem mem_insert (ord : KeyOrder) (p : String × JVal) (l : List (String × JVal)) :
    ∀ {q}, q ∈ insert ord p l → q = p ∨ q ∈ l := by
  induction l with
  | nil =>
      intro q hq
      simp only [insert, List.mem_singleton] at hq
      exact Or.inl hq
  | cons r rs ih =>
      intro q hq
      cases hpr : ord.le p.1 r.1 with
      | true =>
          have hins : insert ord p (r :: rs) = p :: r :: rs := by simp [insert, hpr]
          rw [hins] at hq
          rcases List.mem_cons.mp hq with rfl | hq
          · exact Or.inl rfl
          · rcases List.mem_cons.mp hq with rfl | hq
            · exact Or.inr (by simp)
            · exact Or.inr (by simp [hq])
      | false =>
          have hins : insert ord p (r :: rs) = r :: insert ord p rs := by
            simp [insert, hpr]
          rw [hins] at hq
          rcases List.mem_cons.mp hq with rfl | hq
          · exact Or.inr (by simp)
          · rcases ih hq with rfl | hq
            · exact Or.inl rfl
            · exact Or.inr (by simp [hq])

theorem mem_isort (ord : KeyOrder) (l : List (String × JVal)) :
    ∀ {p}, p ∈ isort ord l → p ∈ l := by
  induction l with
  | nil => intro p hp; simp [isort] at hp
  | cons q qs ih =>
      intro p hp
      simp only [isort] at hp
      rcases mem_insert ord q (isort ord qs) hp with rfl | hp
      · exact List.mem_cons_self ..
      · exact List.mem_cons.mpr (Or.inr (ih hp))

/-- If every element of `l` is above `q` and `q` is above `p`, then every
element of `insert p l` is above `q`.  Used for the sortedness of the insertion
step. -/
theorem le_mem_insert (ord : KeyOrder) {q p : String × JVal}
    (hp : ord.le q.1 p.1 = true) :
    ∀ (l : List (String × JVal)), (∀ z ∈ l, ord.le q.1 z.1 = true) →
      ∀ y, y ∈ insert ord p l → ord.le q.1 y.1 = true := by
  intro l
  induction l with
  | nil =>
      intro _ y hy
      simp only [insert, List.mem_singleton] at hy
      subst hy
      exact hp
  | cons h0 rest ih =>
      intro hl y hy
      cases hpr : ord.le p.1 h0.1 with
      | true =>
          have hins : insert ord p (h0 :: rest) = p :: h0 :: rest := by
            simp [insert, hpr]
          rw [hins] at hy
          rcases List.mem_cons.mp hy with rfl | hy
          · exact hp
          · rcases List.mem_cons.mp hy with rfl | hy
            · exact hl y (by simp)
            · exact hl y (by simp [hy])
      | false =>
          have hins : insert ord p (h0 :: rest) = h0 :: insert ord p rest := by
            simp [insert, hpr]
          rw [hins] at hy
          rcases List.mem_cons.mp hy with rfl | hy
          · exact hl y (by simp)
          · exact ih (fun z hz => hl z (by simp [hz])) y hy

/-- Insertion sort produces a sorted list. -/
theorem insert_sorted (ord : KeyOrder) (p : String × JVal) (l : List (String × JVal)) :
    SortedBy ord l → SortedBy ord (insert ord p l) := by
  induction l with
  | nil => intro _; simp [insert, SortedBy]
  | cons q qs ih =>
      intro h
      cases hpq : ord.le p.1 q.1 with
      | true =>
          have hins : insert ord p (q :: qs) = p :: q :: qs := by simp [insert, hpq]
          rw [hins]
          change (p :: q :: qs).Pairwise _
          rw [List.pairwise_cons]
          refine ⟨?_, h⟩
          intro b hb
          rcases List.mem_cons.mp hb with rfl | hb
          · exact hpq
          · have hqb : ord.le q.1 b.1 = true := (List.pairwise_cons.mp h).1 b hb
            exact ord.trans p.1 q.1 b.1 hpq hqb
      | false =>
          have hins : insert ord p (q :: qs) = q :: insert ord p qs := by
            simp [insert, hpq]
          rw [hins]
          have hqp : ord.le q.1 p.1 = true := by
            rcases ord.total p.1 q.1 with hle | hle
            · rw [hpq] at hle
              exact absurd hle (by simp)
            · exact hle
          change (q :: insert ord p qs).Pairwise _
          rw [List.pairwise_cons]
          refine ⟨le_mem_insert ord hqp qs (List.pairwise_cons.mp h).1,
            ih (List.pairwise_cons.mp h).2⟩

theorem isort_sorted (ord : KeyOrder) (l : List (String × JVal)) :
    SortedBy ord (isort ord l) := by
  induction l with
  | nil => simp [isort, SortedBy]
  | cons p ps ih =>
      simp only [isort]
      exact insert_sorted ord p (isort ord ps) ih

/-- Inserting an element that is below every element of `l` puts it at the
front. -/
theorem insert_eq_cons (ord : KeyOrder) {p : String × JVal} (l : List (String × JVal))
    (h : ∀ b ∈ l, ord.le p.1 b.1 = true) : insert ord p l = p :: l := by
  induction l with
  | nil => rfl
  | cons r rs ih =>
      have hpr : ord.le p.1 r.1 = true := h r (by simp)
      simp [insert, hpr]

/-- Sorting an already-sorted list changes nothing, so the canonical form is a
fixed point of the canonicaliser. -/
theorem isort_id_of_sorted (ord : KeyOrder) (l : List (String × JVal)) :
    SortedBy ord l → isort ord l = l := by
  induction l with
  | nil => intro _; rfl
  | cons p ps ih =>
      intro h
      cases ps with
      | nil => simp [isort, insert]
      | cons q qs =>
          have htail : SortedBy ord (q :: qs) := (List.pairwise_cons.mp h).2
          have hhead : ∀ b ∈ q :: qs, ord.le p.1 b.1 = true :=
            (List.pairwise_cons.mp h).1
          simp only [isort]
          change insert ord p (isort ord (q :: qs)) = p :: q :: qs
          rw [ih htail]
          exact insert_eq_cons ord (q :: qs) hhead

/-! ## Dropping `undefined` properties -/

/-- `dropUndef` mirrors the `if (val !== undefined) out[key] = ...` line. -/
def dropUndef : List (String × JVal) → List (String × JVal)
  | [] => []
  | p :: rest => if p.2.isUndef then dropUndef rest else p :: dropUndef rest

@[simp] theorem dropUndef_cons_undef (k : String) (rest : List (String × JVal)) :
    dropUndef ((k, JVal.undef) :: rest) = dropUndef rest := by
  simp [dropUndef]

theorem dropUndef_no_undef (l : List (String × JVal)) :
    ∀ p ∈ dropUndef l, p.2.isUndef = false := by
  induction l with
  | nil => intro p hp; simp [dropUndef] at hp
  | cons q rest ih =>
      intro p hp
      cases hq : q.2.isUndef with
      | true =>
          simp only [dropUndef, hq] at hp
          exact ih p hp
      | false =>
          simp only [dropUndef, hq] at hp
          rcases List.mem_cons.mp hp with rfl | hp
          · exact hq
          · exact ih p hp

theorem dropUndef_of_clean (l : List (String × JVal))
    (h : ∀ p ∈ l, p.2.isUndef = false) : dropUndef l = l := by
  induction l with
  | nil => rfl
  | cons q rest ih =>
      have hq : q.2.isUndef = false := h q (by simp)
      have hrest : ∀ p ∈ rest, p.2.isUndef = false := fun p hp => h p (by simp [hp])
      simp [dropUndef, hq, ih hrest]

theorem mem_dropUndef (l : List (String × JVal)) :
    ∀ {p}, p ∈ dropUndef l → p ∈ l := by
  induction l with
  | nil => intro p hp; simp [dropUndef] at hp
  | cons q rest ih =>
      intro p hp
      cases hq : q.2.isUndef with
      | true =>
          simp only [dropUndef, hq] at hp
          exact List.mem_cons.mpr (Or.inr (ih hp))
      | false =>
          simp only [dropUndef, hq] at hp
          rcases List.mem_cons.mp hp with rfl | hp
          · exact List.mem_cons_self ..
          · exact List.mem_cons.mpr (Or.inr (ih hp))

/-! ## A structural size, used to justify the inductive proofs below -/

mutual
  /-- Number of constructors in a value (at least 1). -/
  def jvalSize : JVal → Nat
    | .undef => 1
    | .null => 1
    | .bool _ => 1
    | .num _ => 1
    | .str _ => 1
    | .arr xs => 1 + jvalListSize xs
    | .obj kvs => 1 + jvalPairsSize kvs

  def jvalListSize : List JVal → Nat
    | [] => 0
    | x :: xs => jvalSize x + 1 + jvalListSize xs

  def jvalPairsSize : List (String × JVal) → Nat
    | [] => 0
    | (_, v) :: rest => jvalSize v + 1 + jvalPairsSize rest
end

theorem jvalSize_pos : ∀ v : JVal, 0 < jvalSize v
  | .undef => by simp [jvalSize]
  | .null => by simp [jvalSize]
  | .bool _ => by simp [jvalSize]
  | .num _ => by simp [jvalSize]
  | .str _ => by simp [jvalSize]
  | .arr xs => by simp only [jvalSize]; omega
  | .obj kvs => by simp only [jvalSize]; omega

theorem jvalSize_lt_of_mem_list {xs : List JVal} {x : JVal} (hx : x ∈ xs) :
    jvalSize x < jvalListSize xs := by
  induction xs with
  | nil => simp at hx
  | cons y rest ih =>
      simp only [jvalListSize]
      rcases List.mem_cons.mp hx with rfl | hx
      · omega
      · have h := ih hx; omega

theorem jvalSize_lt_of_mem_pairs {kvs : List (String × JVal)} {p : String × JVal}
    (hp : p ∈ kvs) : jvalSize p.2 < jvalPairsSize kvs := by
  induction kvs with
  | nil => simp at hp
  | cons q rest ih =>
      obtain ⟨k, v⟩ := q
      simp only [jvalPairsSize]
      rcases List.mem_cons.mp hp with hp | hp
      · subst hp
        show jvalSize v < jvalSize v + 1 + jvalPairsSize rest
        omega
      · have h := ih hp
        show jvalSize p.2 < jvalSize v + 1 + jvalPairsSize rest
        omega

/-! ## Normalisation -/

mutual
  /-- The `JVal` normal form: arrays mapped, object bodies normalised, sorted and
  stripped of `undefined` properties. -/
  def norm (ord : KeyOrder) : JVal → JVal
    | .undef => .null
    | .null => .null
    | .bool b => .bool b
    | .num n => .num n
    | .str s => .str s
    | .arr xs => .arr (normList ord xs)
    | .obj kvs => .obj (isort ord (normBody ord kvs))

  def normList (ord : KeyOrder) : List JVal → List JVal
    | [] => []
    | x :: xs => norm ord x :: normList ord xs

  /-- One pass over an object body: drop `undefined` properties and normalise the
  values that are kept.  Keeping this in the same recursion as `norm` lets Lean
  check termination structurally. -/
  def normBody (ord : KeyOrder) :
      List (String × JVal) → List (String × JVal)
    | [] => []
    | (k, v) :: rest =>
        if v.isUndef then normBody ord rest
        else (k, norm ord v) :: normBody ord rest

  def normPairs (ord : KeyOrder) :
      List (String × JVal) → List (String × JVal)
    | [] => []
    | (k, v) :: rest => (k, norm ord v) :: normPairs ord rest
end

/-- The body of a normalised object: drop `undefined` properties, normalise the
remaining values, then sort the keys.  (This is the order of the TS loop:
iterate the sorted keys, skip `undefined`, normalise what is kept.) -/
def normObj (ord : KeyOrder) (kvs : List (String × JVal)) :
    List (String × JVal) :=
  isort ord (normPairs ord (dropUndef kvs))

/-- The single pass equals "drop, then normalise"; the latter form is the one the
proofs below reason about. -/
theorem normBody_eq (ord : KeyOrder) (kvs : List (String × JVal)) :
    normBody ord kvs = normPairs ord (dropUndef kvs) := by
  induction kvs with
  | nil => rfl
  | cons q rest ih =>
      obtain ⟨k, v⟩ := q
      cases hv : v.isUndef with
      | true => simp [normBody, dropUndef, hv, ih]
      | false => simp [normBody, normPairs, dropUndef, hv, ih]

/-- The normal form of an object is its sorted, normalised body. -/
theorem norm_obj_eq (ord : KeyOrder) (kvs : List (String × JVal)) :
    norm ord (.obj kvs) = .obj (normObj ord kvs) := by
  simp [norm, normObj, normBody_eq]

/-- `normList` is `List.map norm`, but written as an explicit recursion so the
structural-recursion checker can see the descent. -/
theorem normList_eq_map (ord : KeyOrder) (xs : List JVal) :
    normList ord xs = xs.map (norm ord) := by
  induction xs with
  | nil => rfl
  | cons x rest ih => simp [normList, ih]

/-- Normal forms contain no `undefined`. -/
theorem norm_no_undef (ord : KeyOrder) : ∀ v : JVal, (norm ord v).isUndef = false
  | .undef => rfl
  | .null => rfl
  | .bool _ => rfl
  | .num _ => rfl
  | .str _ => rfl
  | .arr _ => rfl
  | .obj _ => rfl

theorem normPairs_no_undef (ord : KeyOrder) (l : List (String × JVal)) :
    ∀ p ∈ normPairs ord l, p.2.isUndef = false := by
  induction l with
  | nil => intro p hp; simp [normPairs] at hp
  | cons q rest ih =>
      obtain ⟨k, v⟩ := q
      intro p hp
      simp only [normPairs] at hp
      rcases List.mem_cons.mp hp with rfl | hp
      · exact norm_no_undef ord v
      · exact ih p hp

/-- The values produced by `normPairs` are already normal; hence `normPairs` is
the identity on any list whose values are normal. -/
theorem normPairs_fixed (ord : KeyOrder) {l : List (String × JVal)}
    (h : ∀ p ∈ l, norm ord p.2 = p.2) : normPairs ord l = l := by
  induction l with
  | nil => rfl
  | cons q rest ih =>
      obtain ⟨k, v⟩ := q
      have hv : norm ord v = v := h (k, v) (by simp)
      have hrest : ∀ p ∈ rest, norm ord p.2 = p.2 := fun p hp => h p (by simp [hp])
      simp [normPairs, hv, ih hrest]

theorem mem_normPairs (ord : KeyOrder) :
    ∀ (l : List (String × JVal)) {p : String × JVal},
      p ∈ normPairs ord l → ∃ q ∈ l, p = (q.1, norm ord q.2)
  | [], p, hp => by simp [normPairs] at hp
  | (k, v) :: rest, p, hp => by
      simp only [normPairs] at hp
      rcases List.mem_cons.mp hp with rfl | hp
      · exact ⟨(k, v), by simp, rfl⟩
      · obtain ⟨q, hq, rfl⟩ := mem_normPairs ord rest hp
        exact ⟨q, by simp [hq], rfl⟩

/-- If the values in the body are already normal, normalising the body again is
the identity.  This is the object-level core of `norm_idempotent`. -/
theorem normObj_stable (ord : KeyOrder) {kvs : List (String × JVal)}
    (hfix : ∀ p ∈ normObj ord kvs, norm ord p.2 = p.2) :
    normObj ord (normObj ord kvs) = normObj ord kvs := by
  simp only [normObj]
  have hclean : ∀ p ∈ isort ord (normPairs ord (dropUndef kvs)), p.2.isUndef = false :=
    fun p hp => normPairs_no_undef ord (dropUndef kvs) p (mem_isort ord _ hp)
  have hfix' : ∀ p ∈ isort ord (normPairs ord (dropUndef kvs)), norm ord p.2 = p.2 :=
    hfix
  rw [dropUndef_of_clean _ hclean, normPairs_fixed ord hfix',
    isort_id_of_sorted ord _ (isort_sorted ord _)]

/-- Normalising twice equals normalising once: a value and its canonical form
are indistinguishable to `canonical()`.  Proved by strong induction on the
number of constructors, because `JVal` recurses through `List`. -/
theorem norm_idempotent_aux (ord : KeyOrder) :
    ∀ n : Nat, ∀ v : JVal, jvalSize v ≤ n → norm ord (norm ord v) = norm ord v := by
  intro n
  induction n using Nat.strongRecOn with
  | ind n ih =>
      intro v hv
      cases v with
      | arr xs =>
          have hxs : jvalListSize xs < n := by
            simp only [jvalSize] at hv
            omega
          have hList : ∀ ys : List JVal, (∀ x ∈ ys, jvalSize x < n) →
              normList ord (normList ord ys) = normList ord ys := by
            intro ys
            induction ys with
            | nil => intro _; rfl
            | cons y rest ihL =>
                intro hy
                simp only [normList]
                rw [ih (jvalSize y) (hy y (by simp)) y (by omega)]
                rw [ihL (fun x hx => hy x (by simp [hx]))]
          simp only [norm]
          rw [hList xs (fun x hx => by
            have := jvalSize_lt_of_mem_list hx; omega)]
      | obj kvs =>
          have hks : jvalPairsSize kvs < n := by
            simp only [jvalSize] at hv
            omega
          have hfix : ∀ p ∈ normObj ord kvs, norm ord p.2 = p.2 := by
            intro p hp
            have hpD : p ∈ normPairs ord (dropUndef kvs) := mem_isort ord _ hp
            obtain ⟨q, hq, rfl⟩ := mem_normPairs ord (dropUndef kvs) hpD
            have hqk : q ∈ kvs := mem_dropUndef kvs hq
            exact ih (jvalSize q.2) (by
              have := jvalSize_lt_of_mem_pairs hqk; omega) q.2 (by omega)
          simp only [norm_obj_eq]
          rw [normObj_stable ord hfix]
      | undef => rfl
      | null => rfl
      | bool _ => rfl
      | num _ => rfl
      | str _ => rfl

/-- **Normalisation is idempotent.** `canonical(canonical(v))` has the same
normal form as `canonical(v)`. -/
theorem norm_idempotent (ord : KeyOrder) (v : JVal) :
    norm ord (norm ord v) = norm ord v :=
  norm_idempotent_aux ord (jvalSize v) v (Nat.le_refl _)

theorem normList_idempotent (ord : KeyOrder) (xs : List JVal) :
    normList ord (normList ord xs) = normList ord xs := by
  cases xs with
  | nil => rfl
  | cons x rest =>
      simp only [normList]
      rw [norm_idempotent ord x, normList_idempotent ord rest]

theorem normPairs_idempotent (ord : KeyOrder) (kvs : List (String × JVal)) :
    normPairs ord (normPairs ord kvs) = normPairs ord kvs := by
  cases kvs with
  | nil => rfl
  | cons kv rest =>
      obtain ⟨k, v⟩ := kv
      simp only [normPairs]
      rw [norm_idempotent ord v, normPairs_idempotent ord rest]

/-- Normalising an object body twice is the same as normalising it once. -/
theorem normObj_idempotent (ord : KeyOrder) (kvs : List (String × JVal)) :
    normObj ord (normObj ord kvs) = normObj ord kvs := by
  apply normObj_stable
  intro p hp
  have hpD : p ∈ normPairs ord (dropUndef kvs) := mem_isort ord _ hp
  obtain ⟨q, _, rfl⟩ := mem_normPairs ord (dropUndef kvs) hpD
  exact norm_idempotent ord q.2

/-- Dropping a property whose value is `undefined` does not change the
canonical form: this is the `if (val !== undefined)` line of `canonical`. -/
theorem norm_drop_undef_field (ord : KeyOrder) (k : String)
    (kvs : List (String × JVal)) :
    norm ord (.obj ((k, .undef) :: kvs)) = norm ord (.obj kvs) := by
  simp [norm, normBody]

/-- The canonical form of an object lists its keys in sorted order. -/
theorem normObj_sorted (ord : KeyOrder) (kvs : List (String × JVal)) :
    SortedBy ord (normObj ord kvs) :=
  isort_sorted ord _

/-! ## Soundness of the canonical equality check -/

/-- The `JSON.stringify` analogue.  `ops.ts` compares `canonical(a) ===
canonical(b)`; the property that makes this a valid equality test is that the
rendering does not identify distinct normal forms.  `JSON.stringify` has that
property for `undefined`-free, already-sorted JSON (numbers and strings
round-trip through JSON).  We record it as a field rather than re-deriving the
lexical details of JS number formatting. -/
structure Renderer where
  render : JVal → String
  injective : ∀ {a b : JVal}, a.isUndef = false → b.isUndef = false →
    render a = render b → a = b

/-- `canonical(a) === canonical(b)` from `ops.ts`, modelled on normal forms. -/
def SameCanonical (r : Renderer) (ord : KeyOrder) (a b : JVal) : Prop :=
  r.render (norm ord a) = r.render (norm ord b)

/-- **Soundness**: equal canonical strings imply equal normal forms, so the
equality check never reports two semantically different values as equal. -/
theorem sameCanonical_sound (r : Renderer) (ord : KeyOrder) (a b : JVal)
    (h : SameCanonical r ord a b) : norm ord a = norm ord b :=
  r.injective (norm_no_undef ord a) (norm_no_undef ord b) h

/-- **Completeness**: equal normal forms always produce equal canonical
strings. -/
theorem sameCanonical_complete (r : Renderer) (ord : KeyOrder) (a b : JVal)
    (h : norm ord a = norm ord b) : SameCanonical r ord a b := by
  simp only [SameCanonical, h]

end Recast
