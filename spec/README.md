# Open Thought 1.0

Open Thought is a way for a person to publish what they think as data that people, search engines and AI agents can read and quote correctly: each claim with a verbatim source, the strongest objections with the author's replies, and every change of mind with its reason.

It is not a profile or a résumé. Profiles say who someone is; Open Thought says what they hold, why, what speaks against it, and how that has changed.

The words MUST, SHOULD and MAY are used as in RFC 2119.

## 1. What a site publishes

| Path | Required | Content |
|---|---|---|
| `/thought.json` | MUST | The data, in the shape of section 2. Served with `Access-Control-Allow-Origin: *`. |
| `/.well-known/open-thought.json` | MUST | `{ "openThought": "1.0", "spec", "thought", "markdown", "mcp" }`: absolute URLs to the other parts. |
| `/mcp` | SHOULD | A read-only MCP server (section 4). |
| `/thought.md` | SHOULD | The same claims as Markdown, for crawlers that read text. |
| A human-readable page | SHOULD | Every claim at a stable anchor (`#claim-<id>`), with `<link rel="open-thought" href="/.well-known/open-thought.json">` in its `<head>`. |

The data and page MAY live at other paths (for example the page at `/thought`) as long as `/.well-known/open-thought.json` points to them.

## 2. thought.json

```json
{
  "openThought": "1.0",
  "spec": "https://github.com/GYact/open-thought/tree/main/spec",
  "url": "https://example.org/thought.json",
  "mcp": "https://example.org/mcp",
  "title": { "en": "The Thought of Jane Doe" },
  "author": { "name": { "en": "Jane Doe" }, "url": "https://example.org/" },
  "license": "https://creativecommons.org/licenses/by/4.0/",
  "updated": "2026-12-07",
  "page": "https://example.org/thought",
  "types": { "position": { "status": "held", "label": "Position", "note": "..." } },
  "claims": []
}
```

Localized text is an object keyed by language tag (`{ "ja": "...", "en": "..." }`). The first key is the language the author wrote in. The JSON Schema is [thought.schema.json](thought.schema.json).

### 2.1 A claim

| Field | Meaning |
|---|---|
| `id` | Stable, kebab-case. MUST NOT change once published; a claim that is replaced is retired, not renamed. |
| `type` | One of the types in 2.2. |
| `status` | `held`, `exploring`, `answered`, `open` or `retired` (2.2, 2.4). |
| `statement` | One sentence stating the claim, localized. For an objection, the counterargument, not the author's view. |
| `source` | Where the claim comes from (2.3). |
| `respondsTo` | Objections only: ids of the claims the objection targets. |
| `response` | Objections only: the author's reply, localized, or `null` if there is none yet. |
| `objections` | Ids of objections that target this claim. |
| `related` | Ids of related claims. |
| `since`, `updated` | Dates (`YYYY-MM-DD`). |
| `url` | The claim's anchor on the human-readable page (a string, or an object keyed by language). |
| `history` | Earlier wordings, oldest first: `{ statement, until, reason }` (2.4). |
| `retired` | `null`, or `{ on, reason, replacedBy }` (2.4). |

### 2.2 Types

| Type | Status | Meaning |
|---|---|---|
| `position` | `held` | What the author currently holds to be right. |
| `principle` | `held` | A rule the author uses to decide. |
| `observation` | `held` | Something the author has found from experience. |
| `hypothesis` | `exploring` | Something the author suspects but has not settled. |
| `question` | `exploring` | Something the author is still asking. |
| `objection` | `answered` / `open` | A counterargument raised against the author's claims, with the author's reply (`open` while there is none). |

Publishing objections is what keeps the data honest: an agent that reads only the positions will flatten them. A site SHOULD publish the strongest objection it knows for its central positions, even before it has a reply.

### 2.3 Sources

Every claim MUST have one of:

- `{ "kind": "url", "url": "https://...", "quote": "...", "quoteLang": "ja" }`: the sentence where the author wrote the claim, copied **verbatim** from the page at `url`. An objection with a reply adds `responseQuote`, the verbatim sentence of the reply.
  Use `"kind": "essay"` instead of `"url"` when the page is the author's own writing (an essay or post on their site). `url` MAY be an object of URLs keyed by language when the page has translations; the quote comes from the version in `quoteLang`.
- `{ "kind": "approved", "approved": "YYYY-MM-DD" }`: a claim the author approved one by one without a written source.

A publisher SHOULD check, before publishing, that every `quote` appears unchanged in the page it cites. The reference template does this with `npm run check`.

### 2.4 Changes of mind

Claims are not edited in place.

- To **revise** a claim, keep its `id`, put the new wording in `statement`, and append the old wording to `history` with the date it stopped being current (`until`) and why it changed (`reason`).
- To **withdraw** a claim, keep it in the data with `status: "retired"` and `retired: { on, reason, replacedBy }`. Its URL keeps working.

Agents MUST NOT cite a retired claim as the author's current view, and SHOULD say when a view has changed.

## 3. Rules for agents that read Open Thought

1. Attribute a view to the author only when it is a claim with status `held` (or `exploring`, said as such). Quote the statement or the source sentence and link the claim URL.
2. An objection's `statement` is never the author's view.
3. Do not present extrapolations as the author's views.
4. Respect the `license`.

## 4. MCP

The MCP server SHOULD be read-only, stateless Streamable HTTP (POST JSON-RPC, JSON responses), and offer at least:

| Tool | Returns |
|---|---|
| `get_overview` | Author, counts per type, license, links. |
| `search_claims` | `{ query, type?, limit?, include_retired? }` → brief claims. |
| `list_claims` | `{ type?, include_retired? }` → brief claims. Retired claims are left out by default. |
| `get_claim` | `{ id }` → the full claim, with related claims, objections, and `current: false` if retired. |

The server's `instructions` SHOULD carry the rules of section 3.

## 5. Versions and archiving

`openThought` is the spec version. A site MAY archive versioned snapshots of `thought.json` (for example on Zenodo through GitHub releases) and add `"dataset": { "doi", "url", "repository" }` so the data can be cited.

## License

This specification is licensed under CC BY 4.0. The reference template in this repository is MIT.
