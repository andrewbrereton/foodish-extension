# src/contract: the wire contract

This directory is the source of truth for everything that crosses the wire between the extension and the Foodish backend. The private backend imports it through a git submodule, so the extension and the server share one copy of the schemas and of `contentHash`.

## Rules for code in this directory

- It must run unchanged in browsers (extension pages, content scripts, service worker) and in Cloudflare Workers. Use only WebCrypto (the global `crypto.subtle`, not `globalThis.crypto`, which Workers types don't declare), `TextEncoder` and the ECMAScript standard library. No Node APIs, no DOM APIs. `pnpm typecheck:contract` checks this directory with no DOM lib, against both the WebWorker lib and `@cloudflare/workers-types`; CI runs it.
- zod is the only dependency, and nothing here imports from outside `src/contract/` (`tests/contract/imports.test.ts` checks).
- Import it through `src/contract/index.ts`.

## What's here

| Export | Direction | Parsing |
| --- | --- | --- |
| `ExtractedProduct` | what `src/extract/` produces from a product page | strict |
| `Contribution` | client → server, when contribution is on, new or changed product | strict |
| `Confirmation` | client → server, when contribution is on, `match` or `differ` against a pending version | strict |
| `FailureReport` | client → server, anonymous extraction-failure count | strict |
| `Manifest` | R2 → client, daily | lenient |
| `Snapshot`, `SnapshotRecord` | R2 → client | lenient |
| `Delta` | R2 → client | lenient |
| `contentHash`, `canonicalContent`, `normaliseText` | both sides | |
| `isValidGtin`, `toGtin14`, `listingKey` | both sides | |
| `serializeContribution`, `MAX_CONTRIBUTION_BYTES` | client (server enforces the same limit) | |
| `parseContributionBody` | server: size check, then strict parse | |
| `CONTRACT_VERSION`, `HASH_VERSION` | both sides | |

**Strict** schemas (`z.strictObject`) reject unknown keys. They describe what the server accepts, so a client can't smuggle extra data, and the server rejects anything it doesn't understand.

**Lenient** schemas (`z.looseObject`) keep unknown keys, so an older install still parses files that a newer server writes.

Field names are camelCase on the wire, the same as in TypeScript, so payloads need no mapping layer.

### Notes on the shapes

- A **listing key** is `<retailer>:<retailerSku>`, e.g. `coles:1234567`. Use `listingKey()`. The lenient schemas accept any lowercase retailer id, so old installs tolerate retailers added later. A SKU never contains whitespace or `:`.
- `gtin` is all digits, GTIN-8, -12, -13 or -14, with a valid GS1 check digit (`isValidGtin`). It is not padded or trimmed; `src/extract/` must clean it before it gets here.
- **GTIN matching.** A `gtin` is stored and sent exactly as the retailer publishes it. To compare or index GTINs, use `toGtin14()`, which left-pads a valid GTIN-8/12/13 with zeros to 14 digits (GS1's normal form), so `9300633627164` and `09300633627164` match. It does **not** fold the indicator digit: Woolworths often publishes a GTIN-14 with indicator `1` (`19361485000878`) where the pack and Coles carry an EAN-13. In GS1 terms a non-zero indicator is a different trade item with its own check digit, and folding it could merge a case or multipack with a single unit, so those two only meet through the retailer listing (`<retailer>:<sku>`).
- `packSize` and `servingSize` are `{ value, unit }` with unit `g | kg | mL | L | each`, or `null` when the page doesn't state them.
- `ingredientsRaw` is `null` when the page has no machine-readable ingredient text. `ingredientsIsImage` says whether the retailer shows ingredients only as an image. Both mean unknown, never "no ingredients".
- Nutrients are numbers or `null` (not stated). `dietaryFibreG` may also be omitted, because the Australian panel doesn't require it.
- `hsr` is 0.5 to 5 in half-star steps, or `null`.
- `token` is the daily contributor token, base64url without padding (16 to 128 characters). How it is derived belongs to `src/contribute/`.
- `FailureReport.field` is a fixed list (`FAILURE_FIELDS`), so a report can never carry free text such as a URL. It has no token.
- `Manifest.saltDay` is the calendar day (`YYYY-MM-DD`) in AEST (UTC+10, Australia/Brisbane, no daylight saving) that `dailySalt` belongs to. `dailySalt` is standard base64.
- All URLs in the manifest must be `https:`.
- `SnapshotRecord.status`: `confirmed` (enough independent contributors agreed), `unconfirmed` (one source so far), `pending` (a newer version awaits confirmation). To apply a `Delta`, remove its `removes` keys, then upsert its `upserts`.

### Files on R2

The manifest, snapshot, deltas and extract rules are static files on `data.foodish.fyi` (R2). The publish job (backend) must follow these rules, because the client checks them:

- **Checksums cover the stored bytes.** Every `sha256` in the manifest (`snapshot.sha256`, `deltas[].sha256`, `rules.sha256`) is the lowercase hex SHA-256 of the object's bytes exactly as stored in R2 and served. For a gzip file that is the **compressed** bytes, not the JSON inside. `snapshot.bytes` is the stored (compressed) size.
- **Serve gzip as an opaque file.** Upload `.gz` objects with `Content-Type: application/gzip` and **no** `Content-Encoding` header (in R2's `httpMetadata`: set `contentType`, leave `contentEncoding` unset). With `Content-Encoding: gzip` the browser would decompress the body before the extension sees it, the checksum of what it receives would not match, and every sync would fail with a checksum error. Don't let a CDN rule or transform add it either.
- The client decides whether to gunzip from the gzip magic bytes (`1f 8b`), not from the URL or headers, so an uncompressed JSON file also works; its checksum is then over the uncompressed bytes, because those are what is stored.
- **Snapshot layout.** The snapshot is a single JSON object (`Snapshot`), gzip-compressed, not NDJSON. The client streams it: it gunzips and splits it incrementally, validating each element of `records` as it completes and writing them to IndexedDB in batches, so it never holds the whole file decompressed. Any top-level key may come before or after `records`, and whitespace between tokens is allowed. `records` must appear exactly once and must be an array.

### Size limit

A serialised `Contribution` must be at most `MAX_CONTRIBUTION_BYTES` (16384) bytes of UTF-8 JSON. `serializeContribution()` validates the contribution against the schema, serialises it with `JSON.stringify`, and throws `ContributionTooLargeError` if it is too big. Always send what it returns. The server applies the same limit to the raw request body with `parseContributionBody()`, which checks the byte length before parsing.

## Compatibility rules

Installs update on the browser's schedule, not ours. **Assume some installs run a version up to 30 days old**, and keep both directions working for at least that long.

1. **Changes are additive only.** Add optional fields; never rename, remove, retype or tighten an existing field. If a field must change meaning, add a new field and keep writing the old one until no supported install reads it.
2. **Bump `CONTRACT_VERSION`** whenever the set of fields changes. Every payload and every downloaded file carries `contractVersion`.
3. **The server ships first.** Deploy a backend that accepts the new version before releasing an extension that sends it. The server must keep accepting every `contractVersion` sent by installs from the last 30 days (in practice, every version since the oldest supported release).
4. **The client never rejects a newer file for being newer.** The lenient schemas accept any `contractVersion` of 1 or more and keep unknown keys. The strict outbound schemas only allow versions up to the client's own `CONTRACT_VERSION`.
5. **Adding an enum value is a breaking change for old clients** (a record with `status: "retired"` fails an old schema). Avoid it. If it can't be avoided, the client parses snapshot and delta records one by one and skips records that fail, rather than rejecting the whole file. `src/store/` must do this.
6. **Never change the content hash casually.** Every stored hash in the dataset depends on it. A change means bumping `HASH_VERSION`, regenerating the golden vectors in both repos, and a migration plan for the snapshot (old installs keep sending old hashes for up to 30 days).
7. **Any change here needs matching changes in `foodish-web`**: bump the submodule and run its tests against `tests/fixtures/hash/vectors.json`.

## content hash

`contentHash(product)` returns the SHA-256, in lowercase hex, of a canonical string built from four fields only: `ingredientsRaw`, `allergens`, `nutrition` and `packSize`. Name, brand, GTIN, serving size, HSR, category, `ingredientsIsImage` and `extractedAt` are **not** hashed.

Normalisation removes differences in presentation (whitespace, case, typographic punctuation, number formatting). It **never reorders** anything: ingredient order, allergen order and the order of the two allergen lists are all significant.

The golden vectors in `tests/fixtures/hash/vectors.json` pin the algorithm. A reimplementation is correct when it reproduces every `canonical` and `sha256` in that file.

### Text normalisation (`normaliseText`)

Applied to `ingredientsRaw` and to each allergen string, in this order:

1. Unicode normalisation form **NFC**.
2. Replace typographic characters with ASCII:

   | Replace with | Code points |
   | --- | --- |
   | `'` (U+0027) | U+2018, U+2019, U+201A, U+201B, U+2032, U+00B4, U+0060, U+FF07 |
   | `"` (U+0022) | U+201C, U+201D, U+201E, U+201F, U+2033, U+00AB, U+00BB, U+FF02 |
   | `-` (U+002D) | U+2010, U+2011, U+2012, U+2013, U+2014, U+2015, U+2212, U+FE58, U+FE63, U+FF0D |
   | `(` | U+FF08 |
   | `)` | U+FF09 |
   | `[` | U+FF3B, U+3010, U+3014 |
   | `]` | U+FF3D, U+3011, U+3015 |
   | `{` | U+FF5B |
   | `}` | U+FF5D |
   | `,` | U+FF0C |
   | `;` | U+FF1B |
   | `:` | U+FF1A |
   | `.` | U+FF0E |
   | `%` | U+FF05 |

3. Delete U+00AD (soft hyphen), U+200B, U+200C, U+200D (zero-width space, non-joiner, joiner), U+2060 (word joiner) and U+FEFF (BOM).
4. Lowercase with the Unicode default case mapping, locale-independent (ECMAScript `String.prototype.toLowerCase`).
5. Normalise decimals: every match of the regular expression `(?<![0-9.])([0-9]+)\.([0-9]+)(?![0-9]|\.[0-9])` has trailing zeros removed from the fraction, and the `.` too if the fraction becomes empty. So `1.50` → `1.5`, `2.0` → `2`, `10.50.` → `10.5.`, while `1.2.3` is left alone. Only ASCII digits count, and `,` is never treated as a decimal separator.
6. Replace every run of one or more of these whitespace characters with a single space (U+0020): U+0009–U+000D, U+0020, U+0085, U+00A0, U+1680, U+2000–U+200A, U+2028, U+2029, U+202F, U+205F, U+3000.
7. Delete a space immediately before any of `,` `;` `:` `.` `)` `]` `%`.
8. Delete a space immediately after `(` or `[`.
9. Delete a leading and a trailing space (there is at most one of each after step 6).
10. NFC again.

Steps 7 and 8 each make one pass over the string after step 6, so they never see more than one space in a row.

### Numbers (`canonicalNumber`)

Each number (nutrients, pack size) is rounded to 3 decimal places: `q = sign(x) × round(|x| × 1000)`, where `round` rounds half up and all arithmetic is IEEE 754 double precision; the result is `q / 1000`, with −0 written as `0`. It is written in the shortest form that round-trips to the same double (ECMAScript `Number::toString`, which is also what `JSON.stringify` does). All values the schemas allow are below 10²¹, so exponent notation never appears; values below 0.001 round to `0`. So `1.50` → `1.5`, `0.1 + 0.2` → `0.3`, `1000` → `1000`.

### Pack size

Converted to a base unit before rounding: `kg` → `g` (× 1000), `L` → `mL` (× 1000); `g`, `mL` and `each` are unchanged. So 0.65 kg and 650 g hash the same.

### Canonical string (`canonicalContent`)

A single line of JSON with no whitespace between tokens and keys in exactly this order:

```
{"hashVersion":1,
 "ingredients":<string|null>,
 "allergens":{"contains":[<string>,…],"mayContain":[<string>,…]},
 "nutrition":{"basis":"100g"|"100mL",
              "per100":<nutrients>,
              "perServe":<nutrients|null>},
 "packSize":{"value":<number>,"unit":"g"|"mL"|"each"}|null}
```

(Shown on several lines for reading; the real string has no newlines or spaces outside string values.)

`<nutrients>` is

```
{"energyKj":n,"proteinG":n,"fatTotalG":n,"fatSaturatedG":n,"carbohydrateG":n,"sugarsG":n,"dietaryFibreG":n,"sodiumMg":n}
```

where each `n` is a canonical number or `null`. An omitted `dietaryFibreG` is written as `null`.

- `ingredients` is `normaliseText(ingredientsRaw)`, or `null` if `ingredientsRaw` is `null` or normalises to the empty string.
- Each allergen list is the normalised strings in their original order, with empty strings dropped. Duplicates are kept.
- Strings are encoded as by ECMAScript `JSON.stringify`: `"` and `\` are escaped as `\"` and `\\`; U+0008, U+0009, U+000A, U+000C and U+000D as `\b`, `\t`, `\n`, `\f`, `\r`; other code points below U+0020 and lone surrogates as `\u` plus four lowercase hex digits; everything else, including non-ASCII, is written literally.

### Digest

`contentHash = lowercase hex( SHA-256( UTF-8( canonical string ) ) )`, 64 characters.

## Golden vectors

`tests/fixtures/hash/vectors.json` has the shape:

```json
{
  "hashVersion": 1,
  "cases": [
    {
      "id": "base",
      "note": "…",
      "input": { "…": "an ExtractedProduct" },
      "canonical": "{\"hashVersion\":1,…}",
      "sha256": "…",
      "sameAs": "other-id",
      "differsFrom": "other-id"
    }
  ]
}
```

`sameAs` and `differsFrom` are optional and name another case whose hash must be equal or different. `tests/contract/hash.test.ts` checks every case: input → canonical string, canonical string → SHA-256 (with both WebCrypto and an independent implementation), and the `sameAs`/`differsFrom` relations. The backend should run the same file.

To add a case, append it with the expected `canonical` and `sha256` worked out by hand or by a second implementation, not just copied from the output of `contentHash`. Never edit an existing case's expected values without bumping `HASH_VERSION`.
