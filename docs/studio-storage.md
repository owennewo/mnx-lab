# Studio storage — how a piece of music is stored in Cloudflare

**Scope: the shape of the data at rest.** What a *piece* is, which Cloudflare service holds
each part of it, the D1 schema, the R2 key layout, and the rules that keep the whole thing
honest (immutable renditions, one canonical pointer, tags as a projection). Sync protocol,
sharing tiers and the editing authority are named only where they constrain the storage
shape; they get their own documents when they start. The implementation order is the
[studio storage campaign](../roadmap/complete/studio-campaign-storage.md).

History: this began as the roadmap proposal *studio-storage-sync* (2026-08-11, design only),
which also carried the op-log sync engine and the sharing ladder. It was refocused into this
design doc on 2026-09-11 after the first real ingest — two scores exported from Soundslice
with their recordings, syncpoints and lists — settled what the storage unit actually is. The
earlier text, including the CRDT-versus-rebase argument and the sharing tiers, is in git
history at that path; the parts that still bind storage are restated here.

## The unit is a piece, and a piece has many renditions

A **piece** is one item of music as the owner thinks of it: "Blues Run The Game, Ole
Kirkeng's arrangement". It is *not* a file. A piece owns:

- **Renditions** — notation files, any number, any format: the `.gp5` as uploaded, the
  `.gp` Soundslice re-exported, Soundslice's MusicXML, the MNX our converter derived from
  the `.gp`, the MNX derived from the MusicXML. Every one is kept. Every one is immutable.
- **Recordings** — uploaded audio or video, or a link to YouTube, each with its
  **syncpoints** (bar → seconds).
- **Tags** — `dimension:value` pairs, some derived from the music, some asserted by a
  person.
- **Provenance** — where it came from (a Soundslice slice id, an upload), when, and what
  produced each file.

Keeping every rendition is deliberate and is the design's main reason to exist beyond
"studio has songs": with the original, each exporter's output and each converter's output
stored side by side, **a converter bug is a diff** between two renditions of the same piece
rather than a bug report. The first ingest already produced three findings about Soundslice's
MusicXML exporter this way (no title, no capo, blank `<step>` on every flattened note).

### Multiple formats, one canonical pointer

**MNX is the lab's working format, not — yet — its storage format** (decided 2026-09-11,
[studio-storage-source-canonical](../roadmap/inprogress/studio-storage-source-canonical.md)):
the spec is too incomplete to bet a library on. So the service stores what the source
system exported and **nothing derived from it**. Each piece carries a
`canonical_rendition_id`; for a Soundslice piece it is the Soundslice `.gp`, asserted by the
ingest and enforced by the Worker. Everything that needs "the document" resolves through it:

1. Take the canonical rendition — its bytes, in whatever format they are.
2. **Convert where the music is read**: the shells run the clean-room importer
   (`src/importers/`) in a browser worker, exactly as the workbench opens a `.gp` from disk.
3. The MNX exists in memory, for that reader, and is never written back.

No derived MNX child is stored, no converter version is pinned on the service, and a
converter change touches the service not at all. Derived tags (title, artist, capo,
tuning) are a **projection** computed by the ingest tool — from the Soundslice sidecar and
from a conversion it ran in *validation mode* and threw away — and sent with the manifest;
the Worker accepts them and derives nothing itself. Changing the canonical pointer is a row
update. (Rows of derived MNX stored before this decision remain, immutable and unused.)

**Piece ids are the service's.** The Worker derives a piece's id from its source identity
(the first 16 hex digits of a SHA-256 over kind and source id): opaque and URL-safe, so a
reader's `#/piece/<id>` never names the source system, yet deterministic, so a replayed
import lands on the same row. The source itself lives in `source_kind`/`source_id`. The
schema's `-- ulid` comment predates this and is left as the migration wrote it.

**A piece made in studio has no upstream, so the service invents one.** `POST
/api/library/pieces` gives it `source_kind: 'studio'` and a fresh UUID as `source_id`, and
derives the piece id from those exactly as for any other source — so the uniqueness rule,
the immutability of source identity and the id's shape all hold unchanged, and making the
same piece twice is two pieces (sharing one content-addressed blob). Its first rendition is
the `.gp` the browser exported: `role: 'original'`, `producer: 'studio'`, canonical from the
start. **`.gp` is the stored format for studio's own work too** (decided 2026-09-17,
[studio authoring campaign](../roadmap/inprogress/studio-campaign-authoring.md)).

**A saved edit is a checkpoint: a fourth rendition role, `edit`.** `POST
/api/library/pieces/:id/renditions` stores the `.gp` the browser exported as a new immutable
rendition — `role: 'edit'`, `producer: 'studio'`, `derived_from` the rendition it was edited
from — and moves the canonical pointer to it, in one revision-checked write. So the service
holds **every version** of an edited piece, `derived_from` is its lineage, and the pointer
names the current one. The role is validated in the library module, not by a column
constraint, so it needed no migration; the schema comment below is left as the migration
wrote it. Three rules came with it:

- **It must have been edited from what is canonical now.** A checkpoint whose `derived_from`
  is not the current pointer is a conflict, exactly like a stale revision: another device
  saved first, and nothing is overwritten.
- **Saving the bytes already canonical stores nothing**; saving bytes an *older* version had
  (an undo, then a save) is a new version with a new parent sharing the old blob. The
  rendition id is unique per checkpoint, not per content.
- **What the save cost rides as provenance** — `{kind: 'checkpoint', name, check}` — where
  `check` is the browser's measurement of the Guitar Pro round trip. The Worker holds no
  converter and vouches for none of it.

Once the pointer is an `edit`, **the piece's projection is the owner's too**: an ingest of
that slice still adds what Soundslice exported, and moves neither the pointer nor the
derived tags.

**Going back to a version is a pointer move** (`PUT /api/library/pieces/:id/canonical`,
[studio-piece-lifecycle](../roadmap/complete/studio-piece-lifecycle.md)): no rendition is
written, the version left behind is still there, and undoing the revert is another revert.
Any `original`, `export` or `edit` of the piece can be made current; the next checkpoint is
`derived_from` wherever the pointer is, so the lineage branches rather than rewrites. Like a
checkpoint it is refused unless the caller names what is canonical now. If the pointer goes
back to the Soundslice export, the piece is no longer "edited" and an ingest follows it
again.

**The projection keeps what only the sidecar knows.** A Soundslice piece's title and artist
live in its sidecar, and its `.gp` may hold neither — so a save that re-projected tags from
the document alone would erase them. Studio therefore sends such a tag marked `kept: true`,
and the service carries it over **exactly as stored, source and all**; it must already be
the library's. A tag Studio itself once projected is the document's to keep or drop: clear
the artist and the tag goes, go back to a version without one and it goes too.

**An untitled version can receive a library title.** Making it current offers a title
field when its projection has none. The canonical API accepts `library_title` only
alongside a title-free projection, labels it `source_ref: library-title`, and keeps
all ownership/revision checks. This names the library piece; neither the original
rendition nor its imported document is changed. Future checkpoints retain that title
with the existing `kept` mechanism while score metadata has no title. A document title
takes precedence and replaces the library fallback. Cancellation sends no mutation.

**A lossy save leaves a defect report: a fifth role, `evidence`.** When the round trip
through Guitar Pro lost or changed something, the browser offers the document the file was
exported *from*, and the service keeps it as an `mnx` rendition `derived_from` the `edit` it
explains. It is evidence for the operator (`npm run defects:library`), never canonical,
never a version, never read back by a shell — which is why it does not reopen the decision
that MNX is not a storage format: nothing depends on being able to read it later. It is sent
once per new *kind* of loss per session, not per autosave; one that is too big or not valid
MNX is noted in the edit's provenance (`evidence: kept | invalid | too-large | null`) and
dropped, because evidence must never cost the owner their save.

**The pointer is set explicitly and then belongs to the owner.** An import sets canonical
only when the piece has none — for a Soundslice slice, to the Soundslice `.gp`, the most
complete rendition on hand — and never moves it afterwards. A later import adds renditions;
the owner's choice stands. The one exception is a refetch of the same Soundslice export:
while the pointer still names a Soundslice `.gp`, an import moves it to a Soundslice `.gp`
fetched later (never earlier), so an edit made on Soundslice reaches the reader. A pointer
the owner moved elsewhere is never followed off.

**Editing moves the pointer.** A `.gp5` cannot be edited in place. The first studio edit of a
piece produces an MNX document, stored as a new rendition, and canonical moves to it. A
`.gp` exported afterwards is another derived rendition, never a mutation of the original
upload. After the first edit, canonical is necessarily MNX.

## What lives where

| Data | Store | Why there |
| --- | --- | --- |
| Piece identity, provenance, canonical pointer | **D1** | The one cross-piece query surface |
| Rendition files (`.gp`, `.gp5`, `.gpx`, `.musicxml`, `.mnx.json`) | **R2** blob, **D1** row | Immutable, content-addressed. Not because D1 could not hold a 1 MB MNX (its per-value cap is in the low megabytes) but so every rendition shares one store and D1 stays a small index |
| Recordings (uploaded audio/video) | **R2** blob, **D1** row | Bulk of the bytes (10 MB of the first ingest's 12 MB); zero egress |
| YouTube-linked recordings | **D1** row only | Nothing to store but the id |
| Syncpoints | **D1**, JSON column on the recording | ~10 KB, read whole by the player |
| Tags, aliases | **D1** | The most relational data in the design |
| The editable document, once editing exists | **Durable Object** (later) | See *When the Durable Object arrives* |
| KV | **nothing** | Eventually consistent, last-writer-wins: the two properties a record must not have |

**D1** is Cloudflare's hosted SQLite: one database for the whole application, every piece a
row in it, accessed from the Worker through a binding. It is not one database per piece; the
per-object SQLite in the Durable Object section is a different product.

**R2** holds bytes and nothing else. It has no transactions and no logic in front of a write,
which is why it is never the authority for anything that changes; it is the right home for
things that never change.

## D1 schema

```sql
CREATE TABLE pieces (
  id                     TEXT PRIMARY KEY,          -- ulid
  owner                  TEXT NOT NULL,             -- one user today; carried now so multi-user is auth, not migration
  canonical_rendition_id TEXT REFERENCES renditions(id),
  source_kind            TEXT,                      -- 'soundslice' | 'upload'
  source_id              TEXT,                      -- e.g. the slice id 'wJPHc'
  source_url             TEXT,
  revision               INTEGER NOT NULL DEFAULT 0,  -- compare-and-set on every write to the piece
  created_at             TEXT NOT NULL,
  updated_at             TEXT NOT NULL,
  UNIQUE (owner, source_kind, source_id)
);

CREATE TABLE renditions (
  id               TEXT PRIMARY KEY,
  piece_id         TEXT NOT NULL REFERENCES pieces(id),
  format           TEXT NOT NULL,   -- 'gp' | 'gpx' | 'gp5' | 'gp4' | 'gp3' | 'musicxml' | 'mnx'
  role             TEXT NOT NULL,   -- 'original' | 'export' | 'derived'
  filename         TEXT,            -- as uploaded / as exported; presentation, never identity
  sha256           TEXT NOT NULL,
  r2_key           TEXT NOT NULL,   -- 'renditions/<sha256>'; several rows may share one key
  bytes            INTEGER NOT NULL,
  producer         TEXT NOT NULL,   -- 'user-upload' | 'soundslice-exporter' | 'soundslice-cli' | 'guitarpro-mnx' | 'musicxml-mnx' | 'studio'
  producer_version TEXT,            -- package version, plus git sha when run from a checkout
  producer_options TEXT,            -- JSON: the flags the producer ran with (e.g. encoding date off)
  provenance       TEXT,            -- JSON, free-form: upstream sha256, injected header, fetch source
  derived_from     TEXT REFERENCES renditions(id),
  fetched_at       TEXT,
  created_at       TEXT NOT NULL
);

CREATE TABLE recordings (
  id          TEXT PRIMARY KEY,
  piece_id    TEXT NOT NULL REFERENCES pieces(id),
  kind        TEXT NOT NULL,        -- 'audio' | 'video' | 'youtube'
  name        TEXT,
  r2_key      TEXT,                 -- null for youtube
  sha256      TEXT,
  bytes       INTEGER,
  mime        TEXT,
  external_id TEXT,                 -- youtube video id
  duration_s  REAL,
  syncpoints  TEXT,                 -- JSON [[bar, seconds, pos?, hide?]]; PERFORMED bars, 0-based
  source_id   TEXT,                 -- e.g. the soundslice recording id
  created_at  TEXT NOT NULL,
  updated_at  TEXT NOT NULL
);
CREATE UNIQUE INDEX recordings_by_source ON recordings (piece_id, source_id) WHERE source_id IS NOT NULL;

CREATE TABLE tags (
  owner     TEXT NOT NULL,
  piece_id  TEXT NOT NULL REFERENCES pieces(id),
  dimension TEXT NOT NULL,          -- 'title' | 'artist' | 'tuning' | 'capo' | 'list' | 'genre' | 'unknown' | ...
  value     TEXT NOT NULL,
  origin    TEXT NOT NULL,          -- 'derived' | 'asserted'
  sort_key  INTEGER,                -- setlist order
  source_ref TEXT,                  -- asserted-by-import only: e.g. 'soundslice-list:6YDH7'; survives a rename
  PRIMARY KEY (owner, piece_id, dimension, value)
);
CREATE INDEX tags_by_value ON tags (owner, dimension, value);

CREATE TABLE tag_aliases (
  owner           TEXT NOT NULL,
  dimension       TEXT NOT NULL,
  raw_value       TEXT NOT NULL,
  canonical_value TEXT NOT NULL,
  PRIMARY KEY (owner, dimension, raw_value)
);

-- A writer supplies expected_revision + 1. A stale writer aborts the whole batch.
CREATE TRIGGER pieces_revision_cas
BEFORE UPDATE OF revision ON pieces
WHEN NEW.revision != OLD.revision + 1
BEGIN
  SELECT RAISE(ABORT, 'library_revision_conflict');
END;
```

Notes on the choices:

- **Pieces and renditions reference each other.** Insert the piece with a null canonical,
  insert the renditions, then set the pointer. D1 enforces foreign keys; the column stays
  nullable. The same-piece rule — the canonical pointer and every `derived_from` name a
  rendition of *this* piece — is a cross-row check a simple foreign key cannot express, so the Worker
  library module enforces it on every write.
- **No uniqueness on `(piece_id, sha256)`.** Blobs deduplicate by themselves because the R2
  key is the hash; rows are cheap and carry the history. A re-derive that produces the same
  bytes as last time still gets its own row — "converter X at version Y, same result" — which
  is exactly the evidence the re-derive sweep reports.
- **The Soundslice `.gp` is a transformed export, and says so.** Soundslice's export carries an
  empty score header; `soundslice-cli` injects the title and artist before caching it. Its
  producer is therefore `soundslice-cli`, with the raw export's sha256 and the injected header
  in `provenance`. The raw bytes are not kept anywhere; the hash is the audit trail.
- **`renditions.derived_from` is provenance and is not inferable from the canonical
  pointer.** A piece will have several derived renditions with different parents (MNX from
  the `.gp`, MNX from the MusicXML), and the canonical pointer moves while old renditions
  keep their history.
- **Tags carry no `derived_from`.** Derived tags are a cache of one path through the
  rendition graph (canonical → current MNX child → `_x.mnxLab.work`); their inputs are the
  canonical pointer and the converter version, both known without a per-row column, and
  the cache is rebuilt whole. At this library size a full re-index is seconds.
- **Syncpoints as a JSON column** because the player reads the whole array. Split into rows
  only if a query by bar is ever needed.
- **`owner` from day one** costs nothing and matches the tag shape the sharing design wants,
  so a second user is an auth change, not a schema migration.
- **`revision` on pieces** is a compare-and-set token: a writer sends the revision it read
  and the write fails if the piece has moved. It stops a stale ingest run from overwriting a
  newer canonical choice today, and it is the same mechanism studio's saves will need.

## Deleted pieces — `pieces.deleted_at` (studio-piece-lifecycle, 2026-09-17)

Deleting in Studio is **soft**, because nothing here ever deletes: the row, its renditions,
recordings, tags and blobs all stay, and `deleted_at` hides the piece. Migration
`0005_piece_lifecycle.sql`:

```sql
ALTER TABLE pieces ADD COLUMN deleted_at TEXT;
```

A deleted piece is *not found* by every read and every write — browse, facets, tag
completion, alias counts, the piece, its canonical file, its renditions and audio, tags,
recordings, checkpoints — and by everything but `GET /api/library/deleted` (newest first,
with the title and artist it was shown by) and `POST /api/library/pieces/:id/restore`. Both
moves bump the revision; the delete is revision-checked. **A deleted piece still owns its
id**: an ingest of that slice is refused with *deleted in Studio; restore it first*, so it
can neither collide with the row nor quietly bring the piece back.

## Recently opened — `piece_views` (studio-library-navigation, 2026-09-11)

One row per owner and piece, upserted when a piece page opens, read by the library's
`recent` sort. Server-side rather than per browser so the order holds across devices and
survives a cleared browser. Migration `0003_piece_views.sql`:

```sql
CREATE TABLE piece_views (
  owner     TEXT NOT NULL,
  piece_id  TEXT NOT NULL REFERENCES pieces(id),
  opened_at TEXT NOT NULL,
  PRIMARY KEY (owner, piece_id)
);
```

## The owner's setup for a piece — `piece_views.prefs` (2026-09-19)

Beside WHEN a piece was last opened, the same row keeps HOW it was last set up: the source
that was playing (`synth` or a recording id), where the video divider was left
(`videoDividerPercent`, a share of the score frame's width, so it fits whatever window
reopens it), whether the lyrics were left open in the left column (`lyrics`, absent
until the owner chooses — a piece with lyrics then opens with them) and the Instruments sheet's hidden parts and mix, the sound of each part
included — on the synth's host, its instrument too (a factory design, an imported part rig, or the old player's sound). Server-side for the reason `opened_at` is — a nylon
guitar chosen on the laptop is still chosen on the tablet — and per owner, because it is a
preference, not a property of the piece that everyone sharing it would see. Migration
`0006_piece_prefs.sql` adds two columns to `piece_views`; a preference on a piece never
opened creates the row.

```sql
ALTER TABLE piece_views ADD COLUMN prefs TEXT;
ALTER TABLE piece_views ADD COLUMN prefs_updated_at TEXT;
```

**The service keeps it opaque.** `PUT /api/library/pieces/:id/prefs` takes a JSON object,
caps it at `MAX_PIECE_PREFS_BYTES` (64 KiB since 2026-10-09: a part's imported synth rig, about 4 KiB, rides in the mix — core-campaign-synth Phase 6) and stores the text; `getPiece` hands it back on
the snapshot, treating anything unreadable as absent so a junk value can never stop a piece
opening. The Worker's ceiling is `model` + `assist`, and a part mix and an instrument choice
live in `src/audio`, so the shell that writes a shape is the one that checks it
(`normalizePiecePrefs` in `apps/studio/src/scorePreferences.ts`). A new instrument is
therefore never a migration — and a retired one is dropped there: since the old player
went (2026-10-09), a stored `sound` (a sample pack) is ignored and the part plays its default.

**A preference is not an edit.** The write carries no expected revision, never moves the
piece's revision, and the last write wins — otherwise choosing a sound would conflict with
another device's save and read as a change to the score. Studio debounces it at 700 ms, the
way the sync bar debounces its own saves, and a failed write is retried by the next change
rather than shown.

**What survives a new version of the score.** The mix is keyed by part INDEX, which a new
canonical rendition can renumber, so it is stored with the `count` of parts it was left
against (and the `rendition` it came from, as provenance). On open, the mix applies only
while that count still matches the document; the source, named by id, survives regardless,
and a recording since deleted falls back to the synth. The source is CUED, never started.

`mnx-studio.parts.<pieceId>` stays in localStorage underneath as a cache — it paints the
Instruments sheet before the snapshot arrives, it is all a shell without the library has,
and on the first open after this landed it seeds the library from what that browser
remembered.

## Worker library API (item 2)

`worker/library/index.ts` exports `Library(db, bucket)`. Callers
supply the authenticated owner on every operation; this module exposes no HTTP routes.
Item 3 must authenticate its write route before supplying that owner. `getPiece` reads
one consistent snapshot; `findPiece` resolves upstream identity; `listPieces`,
`readRendition`, `readCanonical` (the canonical rendition's bytes, any format) and the
alias methods are owner-scoped. `writePiece` accepts `derived_tags`, the projection: when
present it replaces the piece's derived tags wholesale, when absent they are retained;
only derived dimensions are accepted, each with a `source_ref`. `remove_tags` drops
asserted tags (a missing one is a no-op, so a toggle is idempotent); derived tags are never
removed that way.

**Aliases apply on read.** Every read a person sees — `browsePieces` (with `sort`
`recent` | `title` | `artist` and offset paging), the tag filters, `facets` (every shown
dimension:value among the matching pieces, with counts) and `completeTags` (with counts,
optionally within one dimension) — goes through one *effective tags* query: the stored tag
left-joined to `tag_aliases` on owner, dimension and value, the canonical value winning.
`Library.shown()` applies the same in code to a snapshot's tags so a piece page can draw
the stored value and how it is shown. `recordView` upserts `piece_views`; `deleteAlias`
removes one alias; `listAliases` reports how many pieces each currently corrects.

`writePiece(owner, input)` is the only piece mutation entry. Caller-supplied ids are
stable across retries. `expected_revision: null` creates a piece at revision 0; existing
pieces require their current revision. The first update statement sets the requested
next revision; `pieces_revision_cas` rejects anything other than `OLD.revision + 1`,
so a competing writer aborts the entire batch. A no-op retains its revision and times.
Rendition bytes, lineage and producer identity cannot change under an existing id;
filename, fetch time and provenance may be corrected. New ids may share one hash key.
Recording inputs upsert by source id and retain the stored row id. Missing companions
are retained. `canonical.mode: initialize` preserves any existing pointer; `replace`
is the explicit owner-edit operation. Imports use only `initialize`.

The caller maps producer names to the converter versions in use. A non-MNX canonical
resolves to its matching MNX child, newest by `(created_at, id)` if several history rows
match. No children means no derived tags yet; existing children without a matching
current version cause an error, never a silent clearing or fallback to an older version.
Every piece write re-derives from that selected path. The library validates standard MNX
and the root/part metadata it reads, and checks blob hashes before deriving from stored
MNX. It does not convert formats or use a host wrapper's title.

Derived dimensions are the scalar `work` fields (`title`, `subtitle`, `artist`, `album`,
`copyright`, `source`, `notes`), `creator.<role>`, `tuning` and `capo`. Tuning is explicit
pitches ordered by descending string number, space-separated; nonzero alterations are
signed brackets before the octave, e.g. `F[+1]2`. There are no inferred tuning names or
implicit capo values. The whole `creator.` namespace is reserved for derived tags.
Aliases are display mappings and never modify stored music or raw derived tags.

Stored MNX uses the published schema plus the narrowly validated global `section` and
`rehearsal` labels already emitted by both converters (the score-text proposal). The
storage parser validates those label objects separately and validates the remaining
structure against published MNX, returning the original document unchanged. It does not
accept the full experimental schema. The AI edit route remains published-only. Label
validation is generated from the existing proposal definition; on adoption it can use
the published definition. This preserves source/derived bytes rather than stripping text
to satisfy a narrower validator.

The module accepts buffered blob bytes; the ingest route owns request-size limits and
upload transport. Storage does not expose an unauthenticated route or a direct-upload
credential. Missing write tokens must fail closed when that route is added in item 3.

## R2 key layout

Content-addressed for renditions and recordings, so a re-upload of identical bytes is a
no-op and the key never lies about its contents:

```
renditions/<sha256>                 the file, any format; format and name live in D1
recordings/<sha256>                 uploaded audio/video
```

`performances/<owner>/<id>` is the exception to all of this: what the owner played with Record on, one file to one row, deleted with it after 30 days unless pinned
([play-along.md](play-along.md#performances)). What the listener hears in a recording (`recording_notes`) is a row that goes with its recording.

Filenames and MIME types live on the D1 row, not in object metadata; the row is the record
and a blob may be shared by several rows. Nothing under either prefix is ever overwritten or
deleted by the app; garbage collection of unreferenced blobs is an explicit, separate sweep.

## Writes: order and atomicity

Every write goes through the Worker library module, in this order:

1. **Blobs first.** Put each new rendition or recording into R2 under its hash key, then
   read its size back to verify. A blob with no row is harmless (the sweep collects it); a
   row with no blob is a broken library.
2. **Rows together.** Rendition rows, recording upserts, the canonical pointer, the derived
   tags and the piece's `revision` bump go to D1 as **one batch**, which D1 applies
   transactionally. A reader never sees a piece whose tags describe a rendition that is not
   yet there.
3. **Compare-and-set.** The batch carries the piece revision the writer read; a mismatch
   rejects the whole batch and the writer re-reads. Nothing is ever silently replaced.

The blob is immutable; the row is not. A recording's syncpoints and name may be corrected in
place (upsert on `(piece_id, source_id)`), a rendition's `provenance` may be enriched, and
a piece's pointer may move — each a row update under the revision, none a new blob.

## Tags: derived and asserted, one shape

Every tag is `dimension:value`. The dimension is always present, even when nobody has chosen
it yet: an imported Soundslice list "80s" lands as `unknown:80s` and is renamed to
`genre:80s` by a row update. A hierarchical list path ("tunings / drop d") lands as one
value in a path dimension, not as nested rows.

A dimension is **either derived or asserted, never both**: `title`, `artist`, `tuning` and
`capo` cannot be asserted, so there is never an asserted `artist:X` beside a derived
`artist:Y`. A wrong derived value is corrected through an alias or an edit (below). Two
origins, and the direction of truth differs:

- **Derived** tags are read from the music: `title`, `artist` (and the rest of
  `_x.mnxLab.work`), `tuning` and `capo` from the part-level `strings[]`/`capo`. They are
  **materialised at write time** — on import, and on every accepted edit — into the tags
  table, and are **never typed**. A re-index sweep rebuilds them from the blobs alone. The
  table is a cache of the documents, not a second source of truth.
- **Asserted** tags exist only because a person typed them: lists, genre, setlists. D1 is
  their system of record. Tags an import asserts on the owner's behalf (a Soundslice list
  membership) carry a `source_ref` naming the upstream list, so that after the owner renames
  `unknown:80s` to `genre:80s` the next import sees the list already represented and does
  not resurrect the old row. **An import never deletes a tag**, and a companion missing from
  a later export (a recording removed upstream, a list left) is not a deletion here.

**Truth flows document → tag, never tag → document.** Renaming a derived tag therefore means
one of two distinct things, and the design keeps them apart:

1. **A display-level correction.** `tag_aliases` maps `artist:Bob Dilan` to `Bob Dylan` for
   grouping and display while every document is untouched. Cheap, reversible; a re-index
   still reproduces the raw tag, and the alias still applies.
2. **An actual document edit.** A deliberate "apply to documents" action emits an edit op
   setting `work.artist` on each affected *canonical MNX* through the same op funnel as any
   other edit (`src/edit/ops.ts`), so it is validated, logged and undoable. Each changed
   document then re-derives its tags. Any `.gp` or MusicXML exported afterwards is a **new
   derived rendition**; original uploads are immutable and cannot be renamed inside.

The dangerous version — a SQL update on the tag row that reaches back and rewrites JSON, or
worse, a `.gp` — is not expressible in this shape, which is the point.

**Derived tags come from one rendition.** The `.gp5` of Blues Run The Game says the artist is
"Original version by Jackson C.Frank"; the Soundslice `.gp` says "Jackson C.Frank (Ole
Kirkeng)". Which is the piece's artist is a choice, and the canonical pointer is where the
choice lives.

## Syncpoints index performed bars

Soundslice's syncpoints count bars as performed, with repeats unrolled: Sweet Child O' Mine
has 82 written bars and 139 syncpoints; Blues Run The Game has 151 written bars and 152
syncpoints (the last is an end marker). The column comment records this because a player
that maps them onto written bars will be wrong on any piece with a repeat. The player
campaign's unroll (`core-campaign-player.md`, performed ordinals) is what turns a syncpoint
into a position.

Syncpoints belong to the recording, not to a rendition, and reference none. Their
bar structure comes from the Soundslice rendition. The shared decoder validates
`[performedBar, seconds, offset?, hidePlayhead?]` tuples without dropping fields or
rewriting source data. Offset is 0–480 across a whole bar; sparse bars and multiple
inner-bar anchors are valid, so **syncpoint count is not performed-bar count**.

The [recording sync map](player-recording-sync.md) validates referenced ordinals,
ordered times/positions, coverage and optional end markers against a compiled
traversal. Full coverage means the supplied traversal's final boundary is anchored,
not that all unseen repeat structure has been proved identical. Out-of-range references,
ambiguous/nonsequential maps and unsupported partial visits produce explicit reasons.
Partial coverage never invents a final-bar duration from total recording length.
Storage preserves well-shaped source evidence even when the player cannot follow it;
new malformed fields are rejected before JSON serialization.

## When the Durable Object arrives

Nothing above needs one. A save is a whole-document write of a new rendition — a `.gp`,
for studio's edits as for everything else — and a pointer move. A **Durable Object** is a single-threaded actor with its own private SQLite,
so every request to one document runs one at a time and the object can validate an edit,
apply it, append it to a log, bump a version and persist all of that in one transaction.
Blobs cannot do that: an R2 write is a whole-object replace with no transaction and no logic
in the way, so two devices saving the same document is last-writer-wins and one of them
silently loses.

The trigger is concrete: **the first time a document has two writers** — studio editing the
same piece from two devices, a shared collection, or the assist loop pushing ops
server-side. At that point:

- The DO becomes the **system of record for the live document**: current state plus the op
  log (which is also its version history). It is created lazily on the first edit and exists
  only for edited pieces.
- R2 keeps holding **immutable artefacts**, now including **snapshots exported from the DO**
  at a given version. A snapshot is a pure function of DO state — a cache of the record,
  never the record.
- D1 stays the index over both. The canonical pointer for an edited piece resolves to the
  DO's current snapshot rendition rather than an upload. **The tables do not change shape;
  only what the pointer resolves to does.**

The reasoning that chose a server-authoritative op-log (the Replicache model over
`EditOp`/`applyOp`) rather than a CRDT — the `.mnx.json` **is** the artifact; a foreign
source of truth underneath it is the wrong trade unless real-time co-editing becomes a
headline feature — is recorded in the original proposal (git history of this file) and is
unchanged. So is the boundary note: applying `EditOp`s server-side means a worker needs
`applyOp`, and today's ceiling is `worker: model + assist only`; that is a boundary decision
to make deliberately when the DO starts, in studio's own backend rules.

## Invariants

1. **Blobs are immutable; rows are not.** New bytes are a new rendition row and, if unseen,
   a new R2 key. Nothing in R2 is overwritten by the application. Row metadata — syncpoints,
   filenames, provenance, the pointer — is corrected in place under the piece revision.
2. **One canonical pointer per piece**, and it is the only thing that says which rendition
   is "the document".
3. **Derived tags are a projection** of the canonical rendition seen through the current
   converter; they are never edited and always rebuildable. Asserted tags are data.
4. **Originals are never rewritten.** A correction to metadata is an alias or an edit op on
   the canonical MNX; either way, the uploaded file stands.
5. **Producer, version and options on every rendition**, including the ones third parties
   made (Soundslice's exporter, the CLI that injected its header, an uploader's Guitar Pro).
   When two derived renditions disagree you need to know which side to blame.
6. **Writes are ordered and atomic**: blobs first, then one D1 batch under compare-and-set.
   An import never deletes.

## Two libraries: `npm run sync:library` (2026-10-21)

The local dev library (the primary checkout's `.wrangler/state`) and the deployed one drift
apart when each is imported into or edited on its own. Because piece and rendition ids are
deterministic, the same slice is the same rows in both, and `tools/library-sync.mjs`
reconciles them row by row, in both directions:

```bash
npm run sync:library                                   # the plan: what moves each way, and any conflicts
npm run sync:library -- --apply --writers-stopped      # back both up, write, re-plan (must come back empty)
npm run sync:library -- --apply --writers-stopped --stop-dev-server   # the same, stopping the dev server for the write
npm run sync:library -- --remote-state <dir> ...       # rehearse against a local stand-in for the deployed one
npm run sync:library -- --views ...                    # also sync piece views (last opened, page setup)
```

Piece views (`piece_views`: when each piece was last opened, and its page setup) stay
per-library unless `--views` is passed: they rarely need to travel, and left in they
crowd the plan with lines nobody acts on.

Stop every writer first: the primary checkout's `npm run dev`, which holds the local D1
open, and any studio tab on the deployed site. The first is checked: `--apply` refuses, naming
its processes, while that dev server runs, and `--stop-dev-server` stops it for the write and
starts it again after, detached (`tools/devServer.mjs`; its log in `~/.cache/mnx-lab/dev-server.log`).
The studio tabs cannot be seen from here, so `--writers-stopped` still asserts them.
The server checked is the one of the checkout that owns the local state, so the whole
path — refusal, stop, write, restart — can be rehearsed without either real library: in a
worktree, run `npm run dev` once, copy its `.wrangler/state` aside as the stand-in, make a
piece, then `npm run sync:library -- --local-state $PWD/.wrangler/state --remote-state <copy>
--apply --writers-stopped --stop-dev-server` (rehearsed 2026-11-20: stopped, wrote, converged,
started again on the worktree's port). `--apply` backs both up before writing (to
`~/.cache/mnx-lab/library-sync/<time>/`, or `--backup`): a copy of the local D1 directory,
and a data-only export of the deployed one. A data-only export is used because wrangler's
schema dump does not load back. Both are also copied to the R2 bucket `mnx-studio-backups`
under `library-sync/<time>/`, and read back intact, before anything is written. That bucket
is bound to no Worker, so no app code or sweep can reach it. The SQL each side received
follows the backups there. It refuses to write if either library moved since the plan
was read, and it ends by re-planning: anything left over is printed, and running it again
finishes the job.

Each kind of row has one rule, in the tool's header. The canonical pointer **fast-forwards**
along `derived_from`, and two sides that each saved past a common version are a conflict,
reported and left alone (both lines of renditions are still copied). Recordings and piece
settings follow the newer row. `revision` is never compared across libraries, because it is
each library's own compare-and-set counter. A piece **deleted on the only side
that has it** is not copied; the plan names it as left behind. A piece both sides have
takes the deletion of the side whose piece row changed last. **Hard deletion does not
propagate**: there are no tombstones, so a row removed on one side comes back from the other. Read the plan before
applying it.

## Out of scope here

- The sync protocol (push/pull, client replica, offline queue) and the DO's internal schema.
- The sharing ladder (URL-fragment, tag-shares, publish tier) and copyright handling at the
  publish moment.
- Auth implementation. The chosen Access/user-table boundary is recorded below;
  provisioning and browser integration belong to campaign item 4.
- Cost. Everything here fits the Workers free plan for development; the $5/mo Workers Paid
  plan is the floor the day real users arrive (the free tier's ceilings are hard daily caps
  that fail writes rather than bill).


## User login boundary (item 4)

The owner selected **Cloudflare Access email codes + 30-day sessions + a users-table
check** on 2026-09-11. The [campaign's item 4 decision](../roadmap/complete/studio-campaign-storage.md#item-4-authentication-decision--2026-09-11)
is the implementation contract. The Worker validates the Access JWT, matches its signed
email to a pre-provisioned active user, and uses the stable user id as storage owner.
There is no public registration or automatic user creation during login. Check user
activity on every library request so disabling a user takes effect before cookie expiry.

Migration `0002_users.sql` adds the pre-provisioned identities table:

```sql
CREATE TABLE users (
  id         TEXT PRIMARY KEY NOT NULL CHECK (length(trim(id)) > 0),
  email      TEXT NOT NULL UNIQUE CHECK (length(email) > 0 AND email = lower(trim(email))),
  active     INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
  created_at TEXT NOT NULL
);
```

The first user's id remains `operator`, matching `pieces.owner`, `tags.owner` and
`tag_aliases.owner` for the existing library. Provisioning that identity assigns the
existing pieces without mutating their revisions or rewriting blobs. Email values are
operator-managed account data, not committed seed migrations. Normalize email by trimming
and lowercasing; do not collapse dots or plus-addresses. Existing owner columns remain
logical references; this migration does not rebuild the five application tables.

The owner requested manual provisioning before Access setup. The reusable provisioning
command, edge allowlist synchronization and active-user enforcement are still item 4
work. A users row alone does not enable browser login or enforce suspension: the current
operator API still uses its private token until that integration is deployed.
Access manages browser sessions; no separate studio session store is initially planned.
The private ingest token remains a machine credential, with a scoped Access service
credential planned to keep the operator script working after the edge gate is enabled.


Item 4 implementation and operator commands: [library-access.md](library-access.md).
The Worker derives every browser read owner from a verified Access identity and active
D1 user. Browser and machine audiences are separate; the machine also requires the
write token and active operator. Account rollout verification is tracked in the item.


## Re-derivation sweep (item 5) — retired

Built 2026-09-11 and retired the same day by
[studio-storage-source-canonical](../roadmap/inprogress/studio-storage-source-canonical.md):
with no derived MNX stored there is nothing for a sweep to keep current. Its job — judging
every converter version against every stored source — moved into the ingest tool's
validation mode: `npm run ingest:library` re-validates a slice whenever the projected
tags no longer name the current converter version, prints every schema error per source
per converter, exits nonzero if any conversion failed (having stored everything anyway),
and moves no bytes for a slice the service already holds. `--dry-run` validates the whole
cache without touching the network.
