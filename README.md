# easy-spin-effects

A curated, open database of great-sounding effects for Audiofab's [Easy Spin](https://audiofab.com/products/easy-spin) pedal. Every effect in this repository is an FV-1 program (an Audiofab block diagram, `.spndiagram`; `.spn` assembly and `.hex` are accepted too) paired with a small JSON metadata file that describes the effect, its controls, its author and any license information. The [Easy Spin web tool](https://easy-spin.audiofab.com) reads this repository directly so that users can browse, preview, and flash any of these effects onto their Easy Spin pedal with a single click.

## Repository layout

```
effects/
├── delay/                   <- one folder per category
│   ├── digital-delay.spndiagram <- block diagram source
│   ├── digital-delay.json   <- metadata (name, description, pot labels, ...)
│   └── delays.spnbank       <- a bank of 8 library effects, offered as one
├── distortion/
├── modulation/
├── pitch_chorus/
├── reverb/
└── index.json               <- generated; do not edit by hand
```

Each effect is defined by two files that share the same basename:
- A **source file** — `.spndiagram` (Audiofab Block Diagram), `.spn` (FV-1 assembly), or `.hex` (pre-assembled). If a diagram uses custom blocks, they must be embedded in it (the VS Code extension and the web editor do this when saving).
- A **metadata file** — `.json` — with a stable `id`, human-readable name, description, tags, author, and per-pot labels.

A **bank** (`.spnbank`) groups eight library effects that the web app and the VS Code extension offer as a set, to load all at once. It needs a `name` and a `description`, and each slot must point at an effect in this library: a `path` to its source beside the bank, or a `library` effect id. Slot `name`s and pot `controls` in the bank are the names the pedal shows.

`effects/index.json` and `effects/hash-history.json` are **generated automatically** by [`scripts/build-index.ts`](scripts/build-index.ts) and committed by a GitHub Action on every push to `main`. The build compiles every effect and fails if one doesn't compile. You should never need to edit either file yourself.

## Contributing an effect

### Building your own effect

How do you build your own effects? The easiest way is to use [Audiofab's FV-1 Visual Studio Code extension](https://marketplace.visualstudio.com/items?itemName=ms-audiofab.fv1-vscode). You can also use the excellent [SpinCAD Designer](https://github.com/HolyCityAudio/SpinCAD-Designer).

If you do build something cool, we'd love to add your effect to the library! There are two ways to contribute, depending on how comfortable you are with Git.

### Option 1 — Submit an issue (easiest)

1. Open a [new issue using the **Submit an effect** form](../../issues/new/choose).
2. Fill in the name, category, description, tags, per-pot labels, and author.
3. **Attach your Easy Spin source file** by dragging it into the "Source file" field (or paste the source into a code block).
4. Submit. An Audiofab maintainer will try out your effect, and if it sounds great we'll add it to the repository and credit you as the author.

### Option 2 — Open a pull request

If you're comfortable with Git, you can skip the issue form and contribute directly:

1. Fork the repository.
2. Pick the right category folder under [`effects/`](effects/) (or create a new one if nothing fits).
3. Add your source file — for example `effects/reverb/my-great-reverb.spndiagram`.
4. Add a matching metadata file — `effects/reverb/my-great-reverb.json` — using the schema below.
5. Open a pull request. The PR template will walk you through the checklist.

You do **not** need to touch `effects/index.json` — it is regenerated on merge.

### Metadata schema

Minimum required fields:

```json
{
  "id": "my-great-reverb",
  "name": "My Great Reverb",
  "version": "1.0.0",
  "description": "A one- or two-sentence description of the effect.",
  "category": "Reverb",
  "tags": ["reverb", "lush"],
  "author": "Your Name",
  "hasSource": true,
  "controls": [
    { "pot": 0, "name": "Decay", "description": "Length of the reverb tail.",     "unit": "", "range": [0, 1] },
    { "pot": 1, "name": "Tone",  "description": "High-frequency damping.",        "unit": "", "range": [0, 1] },
    { "pot": 2, "name": "Mix",   "description": "Blend between dry and wet signal.", "unit": "", "range": [0, 1] }
  ]
}
```

Optional fields:
- `license` — add this if the effect has a special license (e.g. `"Not free for commercial use"`).

Rules of thumb:
- `id` must be unique across the repository and should match the filename (kebab-case).
- `category` is free-form but we strongly prefer one of the existing folders so the effect groups with similar effects in the web UI.
- Every pot (0, 1, 2) should have an entry in `controls`, even if it's unused — in that case, set the name to `"Not Used"`.

## License

See [LICENSE](LICENSE). Individual effects may carry their own licensing terms in the metadata's `license` field — please respect those when you reuse an effect.
