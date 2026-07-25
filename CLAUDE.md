# easy-spin-effects — Working Notes for Claude

A **content repository**, not an app: a curated, open database of FV-1 effects for the Easy Spin
pedal. The Easy Spin web tool fetches this repo **directly at runtime** (via
`raw.githubusercontent.com/audiofab/easy-spin-effects/main`) so users can browse, preview, and
flash effects. There is almost no code here — the value is the effects and their metadata.

## Layout: each effect = two files sharing a basename

```
effects/<category>/<name>.<spn|hex|spndiagram>   ← the FV-1 program (source)
effects/<category>/<name>.json                    ← metadata (same basename)
effects/index.json                                ← GENERATED — never hand-edit
```

- **Source formats**, priority order `spn` → `hex` → `spndiagram`. `build-index.ts` auto-detects
  the format by finding the sibling file; **first match wins**. The web app compiles the source
  client-side (via fv1-core `compileEffect`), so all three formats "just work".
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
detects each source format, sorts by category then name, and writes `effects/index.json` with a
`generatedAt` timestamp + derived `directoryPath`/`file`/`format`/`sourceUrl` per entry. A GitHub
Action regenerates and commits `index.json` on every push to `main` — **do not edit it by hand**;
edit the per-effect `.json` and let the index regenerate. If `hasSource` is true but no source
file is found, the build warns and falls back to `format: "spn"`.

## Adding / editing an effect (checklist)

1. Drop `<name>.spn` (or `.hex`/`.spndiagram`) and `<name>.json` into the right `effects/<cat>/`.
2. Fill all required metadata fields; give it a stable unique `id` (the web app hashes program
   binaries to match pedal reads, but the `id` is the durable handle).
3. Run `npm run build-index` locally to validate, or just push and let CI regenerate the index.
