/**
 * build-index.ts
 *
 * Walks the effects/ directory tree, reads every *.json metadata file
 * (skipping the generated index.json and hash-history.json), and merges them
 * into a single effects/index.json that the Easy Spin web app fetches at startup.
 *
 * It also COMPILES every effect with fv1-core and fails the build if one
 * doesn't compile, and appends each effect's current program fingerprint to
 * effects/hash-history.json. A block diagram's compiled binary changes when
 * fv1-core's blocks or optimiser change, not only when the diagram does, so
 * the history is what lets the web app still recognise a pedal programmed
 * with an older build. Entries are only ever added, never removed.
 *
 * fv1-core comes from a sibling ../fv1-core checkout when one is built
 * (local development, same convention as easy-spin-web's vite.config.ts),
 * otherwise from node_modules (CI installs the latest published release).
 *
 * Every *.spnbank is indexed too (`banks`), so the web app can offer a whole
 * bank of library effects to load in one go. Each slot must name an effect in
 * this library: a `path` beside the bank is resolved to that effect's id, and
 * the build fails if a slot points at anything else.
 *
 * Usage:  npx tsx scripts/build-index.ts
 */

import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { resolve, relative, dirname, basename } from "node:path";
import { pathToFileURL } from "node:url";
import { createHash } from "node:crypto";
import { globSync } from "glob";

// ── Types ────────────────────────────────────────────────────────────

interface EffectControl {
  pot: number;
  name: string;
  description: string;
  unit: string;
  range: [number, number];
}

interface EffectMeta {
  id: string;
  name: string;
  version: string;
  description: string;
  category: string;
  tags: string[];
  author: string;
  license?: string;
  hasSource: boolean;
  controls: EffectControl[];
}

type SourceFormat = "spndiagram" | "spn" | "hex";

interface IndexEntry extends EffectMeta {
  /** Relative directory path from the repo root, e.g. "effects/delay" */
  directoryPath: string;
  /** Base filename of the source (without extension), e.g. "digital-delay" */
  file: string;
  /** Primary source format, detected from the file on disk. */
  format: SourceFormat;
  /**
   * EVERY source format present for this effect, in priority order. An effect
   * ported to a block diagram keeps its original .spn beside the .spndiagram,
   * so `format` alone hides one of them. Consumers that specifically want
   * diagrams (the VS Code template picker) filter on this.
   */
  formats: SourceFormat[];
  /** URL to the source on GitHub, using the correct extension for the format. */
  sourceUrl: string;
  /**
   * SHA-256 of every 512-byte program this effect has ever been published as
   * (from hash-history.json), for matching programs read back off a pedal.
   */
  knownHashes: string[];
}

/** Priority order: a block diagram is the primary source when present. */
const SOURCE_FORMATS: SourceFormat[] = ["spndiagram", "spn", "hex"];

interface HashHistoryEntry {
  hash: string;
  source: SourceFormat;
  fv1Core: string;
  recorded: string;
  note?: string;
}
interface HashHistory {
  description: string;
  effects: Record<string, HashHistoryEntry[]>;
}

interface BankSlotControl {
  pot: number;
  name: string;
  description?: string;
  unit?: string;
}

/**
 * One slot of a library bank, shaped like a v3 .spnbank slot that names a
 * library effect, so a consumer can hand the slots straight to its bank loader.
 */
interface BankSlotIndexEntry {
  slot: number;
  /** The library effect's id. */
  library: string;
  /** The bank's name for the slot, when it has one. */
  name?: string;
  /** The bank's pot names, when it has any. */
  controls?: BankSlotControl[];
}

interface BankIndexEntry {
  /** The bank file's base name, e.g. "delays". */
  id: string;
  name: string;
  description: string;
  directoryPath: string;
  file: string;
  sourceUrl: string;
  /** Assigned slots only, in slot order. */
  slots: BankSlotIndexEntry[];
}

interface EffectIndex {
  version: string;
  generatedAt: string;
  categories: string[];
  effects: IndexEntry[];
  banks: BankIndexEntry[];
}

// ── Helpers ──────────────────────────────────────────────────────────

const REPO_ROOT = resolve(__dirname, "..");
const EFFECTS_DIR = resolve(REPO_ROOT, "effects");
const INDEX_PATH = resolve(EFFECTS_DIR, "index.json");
const HISTORY_PATH = resolve(EFFECTS_DIR, "hash-history.json");
const GENERATED = new Set(["index.json", "hash-history.json"]);

/** Load fv1-core: a built sibling checkout if present, else the installed package. */
async function loadFv1Core(): Promise<{ compileEffect: any; version: string }> {
  const sibling = resolve(REPO_ROOT, "..", "fv1-core");
  const root = existsSync(resolve(sibling, "dist", "index.js"))
    ? sibling
    : resolve(REPO_ROOT, "node_modules", "@audiofab-io", "fv1-core");
  if (!existsSync(resolve(root, "dist", "index.js"))) {
    throw new Error(
      "fv1-core not found. Build a sibling ../fv1-core checkout, or `npm install --no-save @audiofab-io/fv1-core`."
    );
  }
  const mod = await import(pathToFileURL(resolve(root, "dist", "index.js")).href);
  const version = JSON.parse(readFileSync(resolve(root, "package.json"), "utf-8")).version;
  console.log(`Using fv1-core ${version} from ${relative(REPO_ROOT, root) || "."}\n`);
  return { compileEffect: mod.compileEffect, version };
}

function sha256Hex(bytes: Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex");
}
const GITHUB_BLOB_BASE =
  "https://github.com/audiofab/easy-spin-effects/blob/main";

const REQUIRED_FIELDS: (keyof EffectMeta)[] = [
  "id",
  "name",
  "version",
  "description",
  "category",
  "tags",
  "author",
  "hasSource",
  "controls",
];

function validate(meta: Record<string, unknown>, filePath: string): void {
  for (const field of REQUIRED_FIELDS) {
    if (!(field in meta)) {
      throw new Error(`Missing required field "${field}" in ${filePath}`);
    }
  }
  const controls = meta.controls as EffectControl[];
  if (!Array.isArray(controls) || controls.length === 0) {
    throw new Error(`"controls" must be a non-empty array in ${filePath}`);
  }
  for (const ctrl of controls) {
    if (typeof ctrl.pot !== "number" || !ctrl.name) {
      throw new Error(
        `Invalid control entry in ${filePath}: each control needs "pot" (number) and "name" (string)`
      );
    }
  }
}

/**
 * Index every .spnbank under effects/. A slot must name a library effect:
 * `library` by id, or `path` to an effect source beside the bank. Anything
 * else (an embedded program, a file outside the library) is an error, since
 * the web app could not load it from the index.
 */
function indexBanks(effects: IndexEntry[]): { banks: BankIndexEntry[]; errors: string[] } {
  const byPath = new Map<string, IndexEntry>();
  for (const e of effects) for (const f of e.formats) byPath.set(`${e.directoryPath}/${e.file}.${f}`, e);
  const ids = new Set(effects.map((e) => e.id));
  const banks: BankIndexEntry[] = [];
  const errors: string[] = [];
  const files = globSync("effects/**/*.spnbank", { cwd: REPO_ROOT, posix: true }).sort();
  for (const relPath of files) {
    const dirPath = dirname(relPath);
    const file = basename(relPath, ".spnbank");
    let bank: any;
    try {
      bank = JSON.parse(readFileSync(resolve(REPO_ROOT, relPath), "utf-8"));
    } catch {
      errors.push(`${relPath}: invalid JSON`);
      continue;
    }
    if (!bank.name) errors.push(`${relPath}: the bank needs a "name"`);
    if (!bank.description) errors.push(`${relPath}: the bank needs a "description"`);
    const slots: BankSlotIndexEntry[] = [];
    for (const slot of Array.isArray(bank.slots) ? bank.slots : []) {
      let library: string | undefined;
      if (slot.source) {
        errors.push(`${relPath} slot ${slot.slot}: embedded programs can't be offered from the library; put the effect in the library and point at it`);
        continue;
      } else if (slot.path) {
        const target = posixJoin(dirPath, slot.path);
        library = byPath.get(target)?.id;
        if (!library) errors.push(`${relPath} slot ${slot.slot}: "${slot.path}" is not an effect in the library`);
      } else if (slot.library) {
        library = slot.library;
        if (!ids.has(library!)) errors.push(`${relPath} slot ${slot.slot}: no library effect "${library}"`);
      } else {
        continue; // empty slot
      }
      if (!library) continue;
      const controls: BankSlotControl[] = (Array.isArray(slot.controls) ? slot.controls : [])
        .filter((c: any) => typeof c?.pot === "number" && typeof c?.name === "string" && c.name.trim())
        .map((c: any) => ({
          pot: c.pot,
          name: c.name,
          ...(c.description ? { description: c.description } : {}),
          ...(c.unit ? { unit: c.unit } : {}),
        }));
      slots.push({
        slot: slot.slot,
        library,
        ...(slot.name ? { name: slot.name } : {}),
        ...(controls.length ? { controls } : {}),
      });
    }
    slots.sort((a, b) => a.slot - b.slot);
    banks.push({
      id: file,
      name: bank.name ?? file,
      description: bank.description ?? "",
      directoryPath: dirPath,
      file,
      sourceUrl: `${GITHUB_BLOB_BASE}/${relPath}`,
      slots,
    });
    console.log(`  ✓ bank ${bank.name ?? file}: ${slots.length} slot(s) — ${relPath}`);
  }
  const seen = new Set<string>();
  for (const b of banks) {
    if (seen.has(b.id)) errors.push(`two banks are both called ${b.id}.spnbank; bank file names must be unique`);
    seen.add(b.id);
  }
  return { banks, errors };
}

/** Join and normalise POSIX paths ("effects/delay" + "./x.spn"), resolving "..". */
function posixJoin(dir: string, rel: string): string {
  const out: string[] = [];
  for (const part of `${dir}/${rel}`.replace(/\\/g, "/").split("/")) {
    if (part === "" || part === ".") continue;
    if (part === "..") out.pop();
    else out.push(part);
  }
  return out.join("/");
}

// ── Main ─────────────────────────────────────────────────────────────

async function buildIndex(): Promise<void> {
  const fv1 = await loadFv1Core();
  const history: HashHistory = existsSync(HISTORY_PATH)
    ? JSON.parse(readFileSync(HISTORY_PATH, "utf-8"))
    : { description: "", effects: {} };
  const today = new Date().toISOString().slice(0, 10);
  const compileFailures: string[] = [];
  let newHashes = 0;

  // Find all effect metadata files under effects/, excluding the generated ones
  const jsonFiles = globSync("effects/**/*.json", {
    cwd: REPO_ROOT,
    posix: true,
  }).filter((f) => !GENERATED.has(basename(f)));

  if (jsonFiles.length === 0) {
    console.error("No effect JSON files found under effects/");
    process.exit(1);
  }

  console.log(`Found ${jsonFiles.length} effect(s):\n`);

  const entries: IndexEntry[] = [];

  for (const relPath of jsonFiles) {
    const absPath = resolve(REPO_ROOT, relPath);
    const raw = readFileSync(absPath, "utf-8");
    let meta: Record<string, unknown>;

    try {
      meta = JSON.parse(raw);
    } catch {
      console.error(`  ✗ ${relPath} — invalid JSON`);
      process.exit(1);
    }

    validate(meta, relPath);

    const dirPath = dirname(relPath); // e.g. "effects/delay"
    const file = basename(relPath, ".json"); // e.g. "digital-delay"

    // Detect source formats by looking for .spndiagram / .spn / .hex next to the
    // .json. `format` is the PRIMARY source (first match in priority order) and is
    // what compiles when the effect is loaded. `formats` lists everything present.
    // A block diagram wins when an effect has more than one source.
    const formats: SourceFormat[] = SOURCE_FORMATS.filter((ext) =>
      existsSync(resolve(dirname(absPath), `${file}.${ext}`))
    );
    const format: SourceFormat | undefined = formats[0];

    if (meta.hasSource && !format) {
      console.warn(
        `  ⚠ ${relPath} — hasSource is true but no .spn, .hex, or .spndiagram source found`
      );
    }

    // Fall back to 'spn' when no source file exists so the type stays satisfied;
    // the entry will be flagged by the warning above.
    const resolvedFormat: SourceFormat = format ?? "spn";
    const sourceUrl = `${GITHUB_BLOB_BASE}/${dirPath}/${file}.${resolvedFormat}`;

    // Compile the primary source exactly as the web app will, and record its
    // fingerprint. Custom blocks a diagram uses must be embedded in it
    // (`customBlocks`): nothing else is installed here, just as in the browser.
    const id = (meta as unknown as EffectMeta).id;
    if (format) {
      try {
        const source = readFileSync(resolve(dirname(absPath), `${file}.${format}`), "utf-8");
        const result = fv1.compileEffect({ format, source });
        const hash = sha256Hex(result.binary);
        const known = (history.effects[id] ??= []);
        if (!known.some((h) => h.hash === hash)) {
          known.push({ hash, source: format, fv1Core: fv1.version, recorded: today });
          newHashes++;
        }
      } catch (err) {
        compileFailures.push(`${relPath}: ${err instanceof Error ? err.message : String(err)}`);
      }
    }

    const entry: IndexEntry = {
      ...(meta as unknown as EffectMeta),
      directoryPath: dirPath,
      file,
      format: resolvedFormat,
      formats: formats.length > 0 ? formats : [resolvedFormat],
      sourceUrl,
      knownHashes: (history.effects[id] ?? []).map((h) => h.hash),
    };

    entries.push(entry);
    console.log(`  ✓ ${entry.name} (${entry.category}) — ${relPath}`);
  }

  // Sort: by category first, then by name within each category
  entries.sort((a, b) => {
    const catCmp = a.category.localeCompare(b.category);
    if (catCmp !== 0) return catCmp;
    return a.name.localeCompare(b.name);
  });

  // Extract unique categories in sorted order
  const categories = [...new Set(entries.map((e) => e.category))].sort();

  console.log("");
  const { banks, errors: bankErrors } = indexBanks(entries);

  const index: EffectIndex = {
    version: "1.0.0",
    generatedAt: new Date().toISOString(),
    categories,
    effects: entries,
    banks,
  };

  if (bankErrors.length > 0) {
    console.error(`\n✗ ${bankErrors.length} bank problem(s):`);
    for (const e of bankErrors) console.error(`  ${e}`);
    process.exit(1);
  }

  if (compileFailures.length > 0) {
    console.error(`\n✗ ${compileFailures.length} effect(s) failed to compile:`);
    for (const f of compileFailures) console.error(`  ${f}`);
    process.exit(1);
  }

  writeFileSync(INDEX_PATH, JSON.stringify(index, null, 2) + "\n", "utf-8");
  writeFileSync(HISTORY_PATH, JSON.stringify(history, null, 2) + "\n", "utf-8");
  console.log(
    `\n✓ Generated ${INDEX_PATH} with ${entries.length} effects in ${categories.length} categories and ${banks.length} bank(s)` +
      `\n✓ ${newHashes} new program fingerprint(s) recorded in ${relative(REPO_ROOT, HISTORY_PATH)}`
  );
}

buildIndex().catch((err) => {
  console.error(err);
  process.exit(1);
});
