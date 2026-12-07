// thought.md を読み、Open Thought の形 (public/thought.json・thought.md・index.html・llms.txt・
// .well-known/open-thought.json) に書き出す。依存なし。検査に落ちたら何も書かずに止まる。
// --verify-quotes を付けると、出典の URL を取りに行き、quote がそのまま本文にあるかも確かめる。
import fs from "node:fs";
import path from "node:path";

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..");
const OUT = path.join(ROOT, "public");
const SPEC_URL = "https://github.com/GYact/open-thought/tree/main/spec";
const SPEC_VERSION = "1.0";

export const TYPES = {
  position: { status: "held", label: "Position", note: "What the author currently holds to be right" },
  principle: { status: "held", label: "Principle", note: "A rule the author uses to decide" },
  observation: { status: "held", label: "Observation", note: "Something the author has found from experience" },
  hypothesis: { status: "exploring", label: "Hypothesis", note: "Something the author suspects but has not settled" },
  question: { status: "exploring", label: "Question", note: "Something the author is still asking" },
  objection: { status: "answered", label: "Objection", note: "A counterargument raised against the author, with the author's reply" },
};

const ID_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const list = (v) => (v ? v.split(",").map((s) => s.trim()).filter(Boolean) : []);

/** `key: value` の行と `key@lang: value` の訳を読む。front matter と命題の本文で同じ書き方 */
function readFields(lines, where, problems) {
  const fields = {};
  for (const raw of lines) {
    const line = raw.trim();
    if (!line || line.startsWith("#")) continue;
    const m = line.match(/^([a-z_]+)(?:@([a-z]{2}(?:-[A-Za-z]{2})?))?:\s*(.*)$/);
    if (!m) {
      problems.push(`${where}: "key: value" の形でない行 / not a "key: value" line: ${line.slice(0, 60)}`);
      continue;
    }
    const [, key, lang, value] = m;
    if (key === "was") {
      (fields.was ??= []).push(value);
    } else if (lang) {
      (fields[`${key}@`] ??= {})[lang] = value;
    } else {
      fields[key] = value;
    }
  }
  return fields;
}

export function parse(text) {
  const problems = [];
  const fm = text.match(/^---\n([\s\S]*?)\n---\n/);
  if (!fm) return { problems: ["先頭に --- で囲んだ front matter が無い / front matter (--- ... ---) is missing"] };
  const meta = readFields(fm[1].split("\n"), "front matter", problems);
  const body = text.slice(fm[0].length);
  const blocks = body.split(/^## /m).slice(1);
  const claims = blocks.map((block) => {
    const [head, ...rest] = block.split("\n");
    const id = head.trim();
    return { id, ...readFields(rest, `## ${id}`, problems) };
  });
  return { meta, claims, problems };
}

const localized = (primaryLang, value, translations) =>
  value === undefined ? undefined : { [primaryLang]: value, ...(translations ?? {}) };

/** was: <以前の言い方> | until: YYYY-MM-DD | reason: <改めた理由> */
function parseWas(entry, where, problems) {
  const parts = Object.fromEntries(
    entry.split("|").map((p, i) => {
      const s = p.trim();
      if (i === 0) return ["statement", s];
      const m = s.match(/^([a-z]+):\s*(.*)$/);
      return m ? [m[1], m[2]] : ["?", s];
    }),
  );
  if (!parts.statement) problems.push(`${where}: was に以前の言い方が無い / was needs the earlier statement`);
  if (!DATE_RE.test(parts.until ?? "")) problems.push(`${where}: was の until が YYYY-MM-DD でない`);
  if (!parts.reason) problems.push(`${where}: was に reason (改めた理由) が無い / was needs a reason`);
  return parts;
}

/** retired: YYYY-MM-DD | reason: <理由> | replaced_by: <id> */
function parseRetired(entry, where, problems) {
  const [date, ...rest] = entry.split("|").map((s) => s.trim());
  const kv = Object.fromEntries(rest.map((s) => s.match(/^([a-z_]+):\s*(.*)$/)?.slice(1) ?? ["?", s]));
  if (!DATE_RE.test(date)) problems.push(`${where}: retired の日付が YYYY-MM-DD でない`);
  if (!kv.reason) problems.push(`${where}: retired に reason が無い / retired needs a reason`);
  return { on: date, reason: kv.reason, replacedBy: kv.replaced_by || null };
}

export function buildDataset(parsed, site) {
  const { meta, claims } = parsed;
  const problems = [...parsed.problems];
  const lang = meta.lang || "en";
  for (const key of ["name", "url", "title"]) if (!meta[key]) problems.push(`front matter: ${key} が無い / ${key} is missing`);
  const ids = new Set();
  for (const c of claims) {
    if (!ID_RE.test(c.id)) problems.push(`## ${c.id}: id は英小文字・数字・ハイフンだけ / id must be kebab-case`);
    if (ids.has(c.id)) problems.push(`## ${c.id}: id が重複 / duplicate id`);
    ids.add(c.id);
  }
  const out = claims.map((c) => {
    const where = `## ${c.id}`;
    if (!TYPES[c.type]) problems.push(`${where}: type は ${Object.keys(TYPES).join(" / ")} のどれか`);
    if (!c.statement) problems.push(`${where}: statement が無い`);
    let source;
    if (c.source) {
      if (!/^https:\/\//.test(c.source)) problems.push(`${where}: source は https の URL / source must be an https URL`);
      if (!c.quote || c.quote.length < 8) problems.push(`${where}: source には quote (出典の本文の文をそのまま) が要る / source needs a verbatim quote`);
      source = { kind: "url", url: c.source, quote: c.quote, quoteLang: lang, ...(c.response_quote ? { responseQuote: c.response_quote } : {}) };
    } else if (c.approved) {
      if (!DATE_RE.test(c.approved)) problems.push(`${where}: approved は YYYY-MM-DD`);
      source = { kind: "approved", approved: c.approved };
    } else {
      problems.push(`${where}: source (URL と quote) か approved (日付) のどちらかが要る / needs source+quote or approved`);
    }
    const respondsTo = list(c.responds_to);
    const related = list(c.related);
    for (const ref of [...respondsTo, ...related]) if (!ids.has(ref)) problems.push(`${where}: ${ref} という命題が無い / no claim ${ref}`);
    if (c.type === "objection") {
      if (respondsTo.length === 0) problems.push(`${where}: objection には responds_to (向けられた命題) が要る`);
      if (c.response && !c.response_quote && source?.kind === "url") problems.push(`${where}: response には response_quote が要る`);
    } else if (respondsTo.length || c.response) {
      problems.push(`${where}: responds_to と response は objection だけが持つ`);
    }
    if (c.since && !DATE_RE.test(c.since)) problems.push(`${where}: since は YYYY-MM-DD`);
    const history = (c.was ?? []).map((w) => parseWas(w, where, problems));
    const retired = c.retired ? parseRetired(c.retired, where, problems) : null;
    if (retired?.replacedBy && !ids.has(retired.replacedBy)) problems.push(`${where}: replaced_by の ${retired.replacedBy} が無い`);
    const status = retired ? "retired" : c.type === "objection" ? (c.response ? "answered" : "open") : TYPES[c.type]?.status;
    return {
      id: c.id,
      type: c.type,
      status,
      statement: localized(lang, c.statement, c["statement@"]),
      source,
      ...(c.type === "objection" ? { respondsTo, response: localized(lang, c.response, c["response@"]) ?? null } : {}),
      objections: [],
      related,
      since: c.since ?? null,
      updated: history.at(-1)?.until ?? c.since ?? null,
      url: `${site}/#claim-${c.id}`,
      history: history.map((h) => ({ statement: { [lang]: h.statement }, until: h.until, reason: { [lang]: h.reason } })),
      retired,
    };
  });
  for (const c of out) {
    for (const target of c.respondsTo ?? []) out.find((x) => x.id === target)?.objections.push(c.id);
  }
  const dates = out.flatMap((c) => [c.updated, c.retired?.on]).filter(Boolean).sort();
  const dataset = {
    openThought: SPEC_VERSION,
    spec: SPEC_URL,
    url: `${site}/thought.json`,
    mcp: `${site}/mcp`,
    title: localized(lang, meta.title, meta["title@"]),
    author: { name: localized(lang, meta.name, meta["name@"]), url: meta.url },
    license: meta.license ?? null,
    updated: dates.at(-1) ?? null,
    page: `${site}/`,
    types: TYPES,
    claims: out,
  };
  return { dataset, problems };
}

async function verifyQuotes(dataset) {
  const problems = [];
  const pages = new Map();
  for (const c of dataset.claims) {
    if (c.source?.kind !== "url") continue;
    if (!pages.has(c.source.url)) {
      const text = await fetch(c.source.url, { signal: AbortSignal.timeout(15_000) })
        .then((r) => (r.ok ? r.text() : ""))
        .catch(() => "");
      pages.set(c.source.url, text.normalize("NFKC"));
    }
    const page = pages.get(c.source.url);
    for (const q of [c.source.quote, c.source.responseQuote].filter(Boolean)) {
      if (!page) problems.push(`## ${c.id}: 出典を取得できない / could not fetch ${c.source.url}`);
      else if (!page.includes(q.normalize("NFKC"))) problems.push(`## ${c.id}: 出典の本文に quote が無い / quote not found in ${c.source.url}: ${q.slice(0, 40)}`);
    }
  }
  return problems;
}

const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[ch]);
const first = (o) => (o ? Object.values(o)[0] : "");

function markdown(d) {
  const lines = [`# ${first(d.title)}`, "", `By ${first(d.author.name)} (${d.author.url}). Open Thought ${d.openThought}: ${d.url} / MCP: ${d.mcp}`, ""];
  for (const [type, t] of Object.entries(d.types)) {
    const items = d.claims.filter((c) => c.type === type);
    if (!items.length) continue;
    lines.push(`## ${t.label}`, "");
    for (const c of items) {
      lines.push(`- **${first(c.statement)}** (${c.status}) — ${c.url}`);
      if (c.source?.kind === "url") lines.push(`  - Source: "${c.source.quote}" ${c.source.url}`);
      if (c.type === "objection") lines.push(`  - Reply: ${c.response ? first(c.response) : "(no reply yet)"}`);
      for (const h of c.history) lines.push(`  - Until ${h.until}: ${first(h.statement)} (changed because: ${first(h.reason)})`);
      if (c.retired) lines.push(`  - Withdrawn ${c.retired.on}: ${c.retired.reason}`);
    }
    lines.push("");
  }
  return lines.join("\n");
}

function html(d) {
  const lang = Object.keys(d.title)[0];
  const rows = d.claims
    .map((c) => {
      const extra = [
        c.source?.kind === "url" ? `<p class="src">「${esc(c.source.quote)}」 <a href="${esc(c.source.url)}">source</a></p>` : "",
        c.type === "objection" ? `<p class="reply">${c.response ? esc(first(c.response)) : "No reply yet."}</p>` : "",
        ...c.history.map((h) => `<p class="was">Until ${esc(h.until)}: ${esc(first(h.statement))} — ${esc(first(h.reason))}</p>`),
      ].join("");
      return `<li id="claim-${esc(c.id)}" class="${esc(c.status)}"><span class="kind">${esc(d.types[c.type]?.label)} · ${esc(c.status)}</span><p class="st">${esc(first(c.statement))}</p>${extra}</li>`;
    })
    .join("\n");
  return `<!doctype html><html lang="${esc(lang)}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(first(d.title))}</title>
<link rel="alternate" type="application/json" href="/thought.json" title="Open Thought">
<link rel="open-thought" href="/.well-known/open-thought.json">
<style>body{font:16px/1.7 system-ui,sans-serif;max-width:46rem;margin:0 auto;padding:3rem 1.25rem;color:#111;background:#fafaf7}
h1{font-size:1.9rem;line-height:1.3}ul{list-style:none;padding:0}li{padding:1.1rem 0;border-top:1px solid #ddd}
.kind{font-size:.8rem;color:#555;letter-spacing:.04em}.st{font-size:1.15rem;margin:.2rem 0}.src,.was,.reply{font-size:.9rem;color:#444;margin:.3rem 0}
.retired .st{text-decoration:line-through;color:#777}a{color:#155e75}</style></head><body>
<h1>${esc(first(d.title))}</h1>
<p>${esc(first(d.author.name))} — <a href="${esc(d.author.url)}">${esc(d.author.url)}</a>. Machine-readable: <a href="/thought.json">thought.json</a> · MCP: <code>${esc(d.mcp)}</code> · <a href="${esc(d.spec)}">Open Thought ${esc(d.openThought)}</a></p>
<ul>${rows}</ul></body></html>`;
}

// 見本 (郷由稀斗の命題) のまま別のサイトに出すと、本人でない場所に本人の思想が載る。
// localhost の手元では動かし、それ以外のホストへのビルドは見本を書き換えるまで止める
const EXAMPLE_HOST = "gyact-tech.com";
const onHost = (url, host) => {
  try {
    const h = new URL(url).hostname;
    return h === host || h.endsWith(`.${host}`);
  } catch {
    return false;
  }
};
export function exampleProblems(parsed, site) {
  if (onHost(site, EXAMPLE_HOST) || (!process.env.VERCEL && /^http:\/\/(localhost|127\.0\.0\.1)(:|\/|$)/.test(site))) return [];
  const problems = [];
  if (onHost(parsed.meta?.url, EXAMPLE_HOST)) {
    problems.push("thought.md の front matter が見本 (郷由稀斗) のまま。name・url・title をあなたのものに書き換えてください / The front matter is still the example (Yukito Go). Replace name, url and title with yours.");
  }
  const borrowed = (parsed.claims ?? []).filter((c) => onHost(c.source, EXAMPLE_HOST)).map((c) => c.id);
  if (borrowed.length) {
    problems.push(`見本の命題 (gyact-tech.com が出典) が残っている: ${borrowed.join(", ")}。あなた自身の命題に置き換えてください / Example claims sourced from gyact-tech.com are still here: replace them with your own.`);
  }
  return problems;
}

async function main() {
  const site = (process.env.SITE_URL || (process.env.VERCEL_PROJECT_PRODUCTION_URL ? `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}` : "http://localhost:3000")).replace(/\/$/, "");
  const parsed = parse(fs.readFileSync(path.join(ROOT, "thought.md"), "utf8").replace(/\r\n/g, "\n"));
  const { dataset, problems } = parsed.claims ? buildDataset(parsed, site) : { problems: parsed.problems };
  problems.push(...exampleProblems(parsed, site));
  if (dataset && process.argv.includes("--verify-quotes")) problems.push(...(await verifyQuotes(dataset)));
  if (problems.length) {
    console.error(`[open-thought] ${problems.length} problem(s):\n- ${problems.join("\n- ")}`);
    process.exit(1);
  }
  fs.mkdirSync(path.join(OUT, ".well-known"), { recursive: true });
  fs.writeFileSync(path.join(OUT, "thought.json"), `${JSON.stringify(dataset, null, 2)}\n`);
  fs.writeFileSync(path.join(OUT, "thought.md"), markdown(dataset));
  fs.writeFileSync(path.join(OUT, "index.html"), html(dataset));
  fs.writeFileSync(
    path.join(OUT, ".well-known", "open-thought.json"),
    `${JSON.stringify({ openThought: dataset.openThought, spec: dataset.spec, thought: dataset.url, markdown: `${site}/thought.md`, mcp: dataset.mcp }, null, 2)}\n`,
  );
  fs.writeFileSync(
    path.join(OUT, "llms.txt"),
    `# ${first(dataset.title)}\n\n> Claims by ${first(dataset.author.name)}, each with a verbatim source quote, objections with replies, and revision history.\n\n- [thought.json](${dataset.url}): Open Thought ${dataset.openThought} data\n- [thought.md](${site}/thought.md): the same claims as Markdown\n- MCP (Streamable HTTP, read-only): ${dataset.mcp}\n`,
  );
  const held = dataset.claims.filter((c) => c.status !== "retired").length;
  console.log(`[open-thought] ${dataset.claims.length} claims (${held} current) -> public/`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(new URL(import.meta.url).pathname)) await main();
