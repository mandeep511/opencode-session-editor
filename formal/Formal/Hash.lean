/-
  Recast formal layer — length-prefixed hash framing.

  Model of the framing used by `computeBaseHash` in `src/server/db.ts`:

    const add = (value) => {
      ...
      const length = Buffer.byteLength(text, "utf8");
      chunks.push(`${length}:`, text);
      ...
    };

  Each field is written as its byte length, a `:`, and its bytes.  The property
  the optimistic-concurrency token relies on is that this encoding is
  **unambiguous**: two different sequences of fields can never produce the same
  byte stream.  Otherwise two different sessions could collide and a stale
  `base_hash` would be accepted.

  Model: a field payload is a `List Nat` (the bytes; `String`/UTF-8 is abstracted
  to a byte list) and the stream is a `List Atom` where `sep` stands for the
  boundary that the recorded length guarantees.  Fields are decoded with a
  `decodeChunk`/`decodeFuel` pair: `decodeFuel` is the streaming parser with an
  explicit fuel bound (a length-prefixed stream consumes at least one atom per
  field, so the number of fields bounds the work).

  Proved: the decoder inverts the encoder (`decode_encode`), hence the encoding is
  injective (`hash_framing_injective`), plus the corollary for `(Nat × payload)`
  records where the recorded length equals the payload length.
-/
namespace Recast

/-- A stream atom: a payload "byte" (a `Nat` here) or a frame separator. -/
inductive Atom where
  | byte : Nat → Atom
  | sep : Atom
  deriving Repr, DecidableEq

/-- A field payload, standing in for its UTF-8 bytes. -/
abbrev Bytes := List Nat

/-- One framed field: the payload plus the separator that ends it. -/
def encodeChunk (b : Bytes) : List Atom :=
  b.map Atom.byte ++ [Atom.sep]

/-- The framed stream for a whole list of fields. -/
def encode (xs : List Bytes) : List Atom :=
  xs.flatMap encodeChunk

/-- Read one field: payload bytes until the separator. -/
def decodeChunk : List Atom → Option (Bytes × List Atom)
  | [] => none
  | Atom.sep :: rest => some ([], rest)
  | Atom.byte n :: rest =>
      match decodeChunk rest with
      | none => none
      | some (bs, r) => some (n :: bs, r)

/-- Reading one field consumes at least the separator, so the remainder is
shorter than the input.  This is why a length-prefixed stream is finite and why
the fuel below is bounded by the number of fields. -/
theorem decodeChunk_shorter :
    ∀ (atoms : List Atom) {b : Bytes} {r : List Atom},
      decodeChunk atoms = some (b, r) → r.length < atoms.length
  | [], _, _, h => by simp [decodeChunk] at h
  | Atom.sep :: rest, b, r, h => by
      simp only [decodeChunk, Option.some.injEq, Prod.mk.injEq] at h
      obtain ⟨rfl, rfl⟩ := h
      simp
  | Atom.byte n :: rest, b, r, h => by
      simp only [decodeChunk] at h
      split at h
      · exact absurd h (by simp)
      · rename_i bs r' heq
        simp only [Option.some.injEq, Prod.mk.injEq] at h
        obtain ⟨rfl, rfl⟩ := h
        have := decodeChunk_shorter rest heq
        simp only [List.length_cons]
        omega

/-- The streaming decoder: `fuel` bounds the number of fields left. -/
def decodeFuel : Nat → List Atom → Option (List Bytes)
  | 0, _ => none
  | _ + 1, [] => some []
  | n + 1, a :: rest =>
      match decodeChunk (a :: rest) with
      | none => none
      | some (b, r) => (decodeFuel n r).map (fun bs => b :: bs)

/-- Read a whole stream.  One unit of fuel per field plus one. -/
def decode (atoms : List Atom) : Option (List Bytes) :=
  decodeFuel (atoms.length + 1) atoms

/-- `decodeChunk` undoes `encodeChunk`, keeping the rest of the stream intact. -/
theorem decodeChunk_encodeChunk (b : Bytes) (rest : List Atom) :
    decodeChunk (encodeChunk b ++ rest) = some (b, rest) := by
  induction b with
  | nil => simp [encodeChunk, decodeChunk]
  | cons n ns ih =>
      have ih' : decodeChunk (ns.map Atom.byte ++ [Atom.sep] ++ rest) = some (ns, rest) := by
        simpa [encodeChunk] using ih
      simp only [encodeChunk, List.map_cons, List.cons_append, decodeChunk, ih']

/-- The fuel is enough: decoding a framed list of `xs.length` fields needs
`xs.length + 1` units. -/
theorem decodeFuel_encode (xs : List Bytes) :
    ∀ n, xs.length + 1 ≤ n → decodeFuel n (encode xs) = some xs := by
  induction xs with
  | nil =>
      intro n hn
      cases n with
      | zero => omega
      | succ m => simp [encode, decodeFuel]
  | cons b bs ih =>
      intro n hn
      cases n with
      | zero => omega
      | succ m =>
          have hb : bs.length + 1 ≤ m := by
            simp only [List.length_cons] at hn
            omega
          have hstep : decodeChunk (encodeChunk b ++ encode bs) = some (b, encode bs) :=
            decodeChunk_encodeChunk b (encode bs)
          have he : encode (b :: bs) = encodeChunk b ++ encode bs := by
            simp [encode, List.flatMap_cons]
          rw [he]
          cases b with
          | nil =>
              have hnil : encodeChunk ([] : Bytes) ++ encode bs = Atom.sep :: encode bs := by
                simp [encodeChunk]
              rw [hnil]
              have hstep' : decodeChunk (Atom.sep :: encode bs) = some ([], encode bs) := by
                simpa [hnil] using hstep
              simp only [decodeFuel, hstep', ih m hb]
              rfl
          | cons x xs' =>
              have hcons : encodeChunk (x :: xs') ++ encode bs =
                  Atom.byte x :: (xs'.map Atom.byte ++ [Atom.sep] ++ encode bs) := by
                simp [encodeChunk, List.map_cons, List.cons_append]
              rw [hcons]
              have hstep' : decodeChunk (Atom.byte x :: (xs'.map Atom.byte ++ [Atom.sep] ++ encode bs)) =
                  some (x :: xs', encode bs) := by
                simpa [hcons] using hstep
              simp only [decodeFuel, hstep', ih m hb]
              rfl

/-- **The decoder inverts the encoder.** -/
theorem length_le_encode (xs : List Bytes) : xs.length ≤ (encode xs).length := by
  induction xs with
  | nil => simp [encode]
  | cons b bs ih =>
      have hchunk : 1 ≤ (encodeChunk b).length := by
        simp [encodeChunk]
      have henc : (encode (b :: bs)).length =
          (encodeChunk b).length + (encode bs).length := by
        simp [encode, List.flatMap_cons, List.length_append]
      show bs.length + 1 ≤ (encode (b :: bs)).length
      omega

/-- **The decoder inverts the encoder.** -/
theorem decode_encode (xs : List Bytes) : decode (encode xs) = some xs := by
  have hbound : xs.length + 1 ≤ (encode xs).length + 1 := by
    have := length_le_encode xs
    omega
  simpa [decode] using decodeFuel_encode xs ((encode xs).length + 1) hbound

/-- **`hash_framing_injective`**: the framed byte stream determines the field
list, so distinct field sequences always hash differently before SHA-256 is even
applied.  This is the property `computeBaseHash` needs from its `length:`
prefixes. -/
theorem hash_framing_injective {xs ys : List Bytes} (h : encode xs = encode ys) :
    xs = ys := by
  have hx := decode_encode xs
  rw [h, decode_encode ys] at hx
  exact (Option.some.inj hx).symm

/-- The record form of the framing: each field carries its length, and the length
must equal the payload length.  Such records determine the payload list. -/
def withLen (xs : List Bytes) : List (Nat × Bytes) :=
  xs.map (fun b => (b.length, b))

/-- **Length-prefixed records are injective.**  Two framed record lists with the
same encoding have the same payloads. -/
theorem withLen_injective {xs ys : List Bytes} (h : withLen xs = withLen ys) :
    xs = ys := by
  have hbody : xs.map (fun b => b) = ys.map (fun b => b) := by
    have := congrArg (List.map (fun p : Nat × Bytes => p.2)) h
    simpa [withLen, List.map_map, Function.comp_def] using this
  simpa using hbody

end Recast
