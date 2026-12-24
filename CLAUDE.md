# easy-spin-effects — Working Notes for Claude

A **content repository**, not an app: a curated, open database of FV-1 effects for the Easy Spin
pedal. The Easy Spin web tool fetches this repo **directly at runtime** (via
`raw.githubusercontent.com/audiofab/easy-spin-effects/main`) so users can browse, preview, and
flash effects. There is almost no code here — the value is the effects and their metadata.

## Layout: each effect = two files sharing a basename

```
effects/<category>/<name>.<spndiagram|spn|hex>   ← the FV-1 program (source)
effects/<category>/<name>.json                    ← metadata (same basename)
effects/index.json                                ← GENERATED — never hand-edit
effects/hash-history.json                         ← GENERATED, append-only — never hand-prune
```

- **Every shipped effect is a `.spndiagram`.** The original `.spn` files were deleted (Dec 2026)
  once every effect had a diagram; `.spn`/`.hex` are still accepted for contributions.
  Priority order `spndiagram` → `spn` → `hex`; `build-index.ts` auto-detects the format by
  finding the sibling file and the first match wins. The web app compiles the source
  client-side (via fv1-core `compileEffect`).
- **A diagram that uses a non-built-in block must embed it** in its `customBlocks` map
  (`{ "<type>": "<.atl text>" }`) — nothing else is installed when the web app or build-index
  compiles it. No shipped effect needs this today. Built-in blocks always win over an embedded
  copy of the same type.
- **An effect that uses a new built-in block needs the fv1-core release that ships it.** CI's
  build-index compiles against the latest *published* fv1-core, and so does the live web app.
  fv1-core 0.14.0 added `math.invert` (chorus, octave-flanger; it used to be an embedded
  `custom.invert`), `effects.modulation.servo_delay` and `control.triangle_lfo` (SCH-1 Chorus,
  Stereo Vibrato), so none of those effects can reach main before that release is out. The
  `swept-echo-*` effects embed their voice block (`effects.modulation.swept_echo`), so only the
  unpacked one has a minimum: 0.18.0, for `control.sum`, `control.octave_curve`,
  `math.soft_limiter` and Servo Delay's long range.
- **Never name an effect, bank or block after someone else's product**, and don't name the product in
  descriptions or tags: describe the sound. Swept Echo and Twin Chorus were renamed for
  this in Dec 2026 (SCH-1 Chorus is a deliberate exception). A renamed effect gets a new `id`, so copy its `hash-history.json` entries to
  the new id, or pedals programmed before the rename are no longer recognised.
- Build effects with the **Audiofab FV-1 VS Code extension** or **SpinCAD Designer**. New ATL
  blocks (e.g. the eight-tap delay) come from `fv1-core`; effects built on them live here.

## Metadata schema (`<name>.json`) — required fields

`id` (stable, unique), `name`, `version`, `description`, `category`, `tags[]`, `author`,
`hasSource` (bool), `controls[]`. Optional: `license`. Each `controls[]` entry needs at least
`pot` (number, 0–2) and `name`; conventionally also `description`, `unit`, `range: [min,max]`.
The three controls map to the pedal's POT0/POT1/POT2. `build-index.ts` **validates** these and
fails the build if any required field is missing or `controls` is empty.

## The index is generated, and committed by CI

`npm run build-index` (= `npx tsx scripts/build-index.ts`) walks `effects/**/*.json`, validates,
detects each source format, **compiles every effect with fv1-core (and fails if any doesn't
compile)**, sorts by category then name, and writes `effects/index.json` with a `generatedAt`
timestamp + derived `directoryPath`/`file`/`format`/`formats`/`sourceUrl`/`knownHashes` per entry.
A GitHub Action regenerates and commits `index.json` and `hash-history.json` on every push to
`main` — **do not edit them by hand**; edit the per-effect `.json` and let the index regenerate.
If `hasSource` is true but no source file is found, the build warns and falls back to
`format: "spn"`.

**Banks.** build-index also indexes every `effects/**/*.spnbank` into `index.json`'s `banks[]`
(`id` = file basename, which must be unique; `name`, `description`, `sourceUrl`, and `slots[]` shaped
like v3 library slots: `{ slot, library: <effect id>, name?, controls? }`). A slot's `path` is
resolved to the effect beside the bank. The build FAILS if a bank lacks `name`/`description`, a
slot embeds its program (`source`), or a slot points at anything that isn't a library effect. The
web app's Banks view and the VS Code "new bank from library" picker read this list, so a bank is
published by committing it — no app release. A bank has 8 slots; leave the spare ones with an empty
`path` (Swept Echo has 6 effects, Twin Chorus 5).

fv1-core comes from a built sibling `../fv1-core` checkout if there is one (local development),
else `node_modules` — CI runs `npm install --no-save @audiofab-io/fv1-core@latest` first, so it
compiles with what the web app ships. It is deliberately not a dependency in package.json.

## Fingerprints: why hash-history.json exists

The web app identifies a program read off a pedal by the SHA-256 of its 512-byte binary. A
diagram's binary depends on fv1-core's blocks and optimiser as well as the diagram, so it changes
whenever fv1-core does — and none of the diagrams compile byte-identically to the old `.spn`
files. `hash-history.json` keeps **every** fingerprint each effect has been published as, keyed by
effect `id`: the 27 legacy `.spn` hashes (recorded with fv1-core 0.13.12 before deletion) plus a
new entry whenever build-index sees a new binary. The index exposes them as `knownHashes`. Never
remove entries — a pedal programmed years ago must still be recognised.

## Adding / editing an effect (checklist)

1. Drop `<name>.spndiagram` (or `.spn`/`.hex`) and `<name>.json` into the right `effects/<cat>/`.
2. Fill all required metadata fields; give it a stable unique `id` (the web app hashes program
   binaries to match pedal reads, but the `id` is the durable handle).
3. Run `npm run build-index` locally to validate, or just push and let CI regenerate the index.
