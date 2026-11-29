# Design

Recast is a proofing desk for machine memory: a conversation is the document, the
database is the press, and every write is a signed proof. The interface is calm
because the action is irreversible until it is verified.

The world is **ink, paper, and a ledger margin** — not a chat product, not a
dashboard, not a neon terminal. Desktop keeps a wide, readable document with a
quiet ledger rail; mobile becomes a reader with a thumb dock and a single
message menu. The same palette and type carry both.

## Palette

Light, the default for daylight work:

| Token | Value | Role |
| --- | --- | --- |
| `--canvas` | `#e4e7df` | desk surface |
| `--surface` | `#f9faf6` | panels and message paper |
| `--surface-2` | `#eef1e8` | quiet blocks, reasoning, code |
| `--ink` | `#191c16` | primary text |
| `--muted` | `#5d6357` | secondary text |
| `--line` | `#cbd0c3` | structural rules |
| `--accent` | `#245243` | bottle green: primary action, selection |
| `--amber` | `#7c510d` | staged work, warnings |
| `--danger` | `#953629` | destructive action and failed checks |

Dark is lamp-lit, not neon: deep green-black `#101410`, paper text `#e7e9df`,
sage accent `#8ec4aa`, warm amber `#e0b06c`. Both themes meet AA for body text;
color is never the only carrier of state.

## Type

- **Public Sans** for UI, labels, and prose controls. 12–15px with a 1.5–1.68
  line height. Numerals are tabular in metadata and diffs.
- **Source Serif 4** for the session title, dialog titles, empty states, and the
  wordmark. It gives the app a document voice without turning every label into
  display type.
- **JetBrains Mono** for ids, paths, diffs, timestamps, code, and tool output.
  Never as a costume for ordinary labels.

Body measure stays at 65–75 characters. The document column is 880px on normal
desktops and 840px when the context rail is visible.

## Composition

- One vertical hairline and sequence numbers form the transcript's spine. It is
  functional wayfinding, not decoration.
- Message rows are open text. Only the user turn gets a paper card; tool calls get
  a bordered block because they are enclosed artifacts. No cards inside cards.
- The desktop context rail is a ledger: facts, recent commits, checks, safety.
  It never contains forms.
- Staged work is amber: a dot in the gutter, a tinted summary value, and an
  `edited` chip. The database is untouched until the review sheet.
- The apply sheet is a single decision: what changes, warnings, one commit
  message, optional write options, and one primary button. Advanced controls and
  exact fields are disclosures.
- Mobile drops the rail, the hover toolbar, and the permanent side panel. It
  earns its own home, reader bar, bottom dock, and sheets.

## Motion

150–200ms, ease-out, state only. The side panel and mobile sheet translate into
place; dialogs fade and lift 8px; the boot line sweeps once. No page-load
choreography, no hover ornament, no infinite glow. Reduced motion removes all
transforms and transitions.

## Components

- Buttons are 32px high (27px small), 7px radius, one border, and one press
  offset. Primary is bottle green. Danger is reserved for writes that destroy.
- Tabs use a 2px underline, not pills. Counts are small mono badges.
- Fields in the session drawer are summary rows that expand into an editor. The
  value is always visible; help copy appears only while editing.
- Checks explain the problem and the recovery in the interface voice. A blocked
  write is a feature.
- The command palette is the one global search surface. `⌘K` opens it; arrows and
  Enter run it.
- Icons are a single 1.7px stroke set drawn in `icons.tsx`. No emoji, no mixed
  families.

## What this deliberately is not

No cream-and-terracotta editorial pastiche, no near-black with an acid accent, no
SaaS card grid, no uppercase eyebrow over every heading, no glass decoration, no
gradient text. The green is a working signal, the serif is a document voice, and
every rule on the page separates or aligns something real.
