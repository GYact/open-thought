// Open Thought の読み取り専用 MCP サーバー (Streamable HTTP の stateless な形。POST の JSON-RPC に JSON で答え、
// SSE もセッションも持たない)。データは build が書いた public/thought.json だけを読むので、ページとずれない。
import fs from "node:fs";

const SUPPORTED_VERSIONS = ["2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05"];
const MAX_BODY_CHARS = 20_000;

const dataset = JSON.parse(fs.readFileSync(new URL("../public/thought.json", import.meta.url), "utf-8"));
const first = (o) => (o ? Object.values(o)[0] : "");
const authorName = first(dataset.author.name);
const SERVER_INFO = { name: "open-thought", title: first(dataset.title), version: dataset.openThought };
const claimById = new Map(dataset.claims.map((c) => [c.id, c]));
const TYPE_IDS = Object.keys(dataset.types);
// 取り下げた命題はいまの立場ではないので、一覧・検索には include_retired を付けた時だけ出す
const isCurrent = (c) => c.status !== "retired";

// インスタンスごとの簡易な回数制限。公開データなので守るのは関数の実行時間だけ
const hits = new Map();
const rateLimited = (ip) => {
  const now = Date.now();
  const recent = (hits.get(ip) || []).filter((t) => now - t < 60_000);
  recent.push(now);
  hits.set(ip, recent);
  if (hits.size > 5000) for (const [k, v] of hits) if (v.every((t) => now - t >= 60_000)) hits.delete(k);
  return recent.length > 60;
};
const clientIp = (req) => {
  const f = req.headers["x-forwarded-for"];
  return typeof f === "string" && f ? f.split(",")[0].trim() : req.headers["x-real-ip"] || "unknown";
};

// 日本語は分かち書きが無いので、語の一致に文字の 2-gram の重なりを足して並べる
const norm = (s) => String(s ?? "").normalize("NFKC").toLowerCase();
const bigrams = (s) => {
  const t = norm(s).replace(/[\s、。・「」（）()，,.:：;；!?！？"'`-]/g, "");
  const out = new Set();
  for (let i = 0; i < t.length - 1; i++) out.add(t.slice(i, i + 2));
  return out;
};
const indexed = dataset.claims.map((c) => {
  const hay = [c.id, ...Object.values(c.statement), c.source?.quote, ...Object.values(c.response ?? {}), ...c.history.flatMap((h) => Object.values(h.statement))].join(" ");
  return { c, hay: norm(hay), grams: bigrams(hay) };
});
const score = (entry, query) => {
  const q = norm(query).trim();
  let s = 0;
  for (const tok of q.split(/\s+/).filter(Boolean)) if (entry.hay.includes(tok)) s += 3;
  const qg = bigrams(q);
  if (qg.size > 0) s += ([...qg].filter((g) => entry.grams.has(g)).length / qg.size) * 4;
  return s;
};

const brief = (c) => ({
  id: c.id,
  type: c.type,
  status: c.status,
  statement: c.statement,
  url: c.url,
  ...(c.type === "objection" ? { response: c.response } : {}),
  ...(c.history.length > 0 ? { revised: c.history.at(-1).until } : {}),
});
const full = (c) => ({
  ...c,
  current: isCurrent(c),
  related: c.related.map((id) => brief(claimById.get(id))),
  objections: c.objections.map((id) => brief(claimById.get(id))),
  ...(c.type === "objection" ? { respondsTo: c.respondsTo.map((id) => brief(claimById.get(id))) } : {}),
  ...(c.retired?.replacedBy ? { replacedBy: brief(claimById.get(c.retired.replacedBy)) } : {}),
});

const typeEnum = { type: "string", enum: TYPE_IDS };
const readOnly = { readOnlyHint: true, openWorldHint: false };
const TOOLS = [
  {
    name: "get_overview",
    title: `Overview of ${first(dataset.title)}`,
    description: `Who ${authorName} is, how many claims of each kind they hold, the license, and how to cite. Call this first.`,
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
    annotations: readOnly,
  },
  {
    name: "search_claims",
    title: "Search claims",
    description: `Search ${authorName}'s claims (positions, principles, observations, hypotheses, questions, and objections raised against them with replies) by words. Use get_claim for the source quote.`,
    inputSchema: {
      type: "object",
      properties: {
        query: { type: "string", minLength: 1, maxLength: 200 },
        type: typeEnum,
        limit: { type: "integer", minimum: 1, maximum: 20, default: 8 },
        include_retired: { type: "boolean", default: false },
      },
      required: ["query"],
      additionalProperties: false,
    },
    annotations: readOnly,
  },
  {
    name: "list_claims",
    title: "List claims",
    description: "List every current claim, optionally of one kind. Withdrawn claims are left out unless include_retired is true.",
    inputSchema: { type: "object", properties: { type: typeEnum, include_retired: { type: "boolean", default: false } }, additionalProperties: false },
    annotations: readOnly,
  },
  {
    name: "get_claim",
    title: "Get a claim with its source",
    description:
      "One claim by id with its source (kind url: a verbatim quote and the URL it comes from; kind approved: approved by the author one by one), related claims, objections, and history (earlier wordings with when and why each changed). For an objection the statement is the counterargument, not the author's view; response is the reply (null if none). If current is false the claim is withdrawn.",
    inputSchema: { type: "object", properties: { id: { type: "string", minLength: 1, maxLength: 100 } }, required: ["id"], additionalProperties: false },
    annotations: readOnly,
  },
];

class ToolError extends Error {}
const checkType = (t) => {
  if (t !== undefined && !TYPE_IDS.includes(t)) throw new ToolError(`type must be one of ${TYPE_IDS.join(", ")}`);
};

const callTool = (name, args = {}) => {
  switch (name) {
    case "get_overview": {
      const held = dataset.claims.filter(isCurrent);
      return {
        title: dataset.title,
        author: dataset.author,
        types: Object.fromEntries(TYPE_IDS.map((t) => [t, { ...dataset.types[t], count: held.filter((c) => c.type === t).length }])),
        claimCount: held.length,
        revisedCount: held.filter((c) => c.history.length > 0).length,
        retiredCount: dataset.claims.length - held.length,
        updated: dataset.updated,
        license: dataset.license,
        page: dataset.page,
        data: dataset.url,
        spec: dataset.spec,
      };
    }
    case "search_claims": {
      if (typeof args.query !== "string" || !args.query.trim()) throw new ToolError("query is required");
      checkType(args.type);
      const limit = Math.min(20, Math.max(1, Number.isInteger(args.limit) ? args.limit : 8));
      const results = indexed
        .filter((e) => (!args.type || e.c.type === args.type) && (args.include_retired === true || isCurrent(e.c)))
        .map((e) => ({ c: e.c, s: score(e, args.query.slice(0, 200)) }))
        .filter((r) => r.s >= 1)
        .sort((a, b) => b.s - a.s)
        .slice(0, limit)
        .map((r) => brief(r.c));
      return { query: args.query, count: results.length, results };
    }
    case "list_claims": {
      checkType(args.type);
      const items = dataset.claims.filter((c) => (!args.type || c.type === args.type) && (args.include_retired === true || isCurrent(c))).map(brief);
      return { count: items.length, claims: items };
    }
    case "get_claim": {
      const c = claimById.get(String(args.id ?? ""));
      if (!c) throw new ToolError(`no claim with id ${String(args.id).slice(0, 100)}; use search_claims or list_claims`);
      return full(c);
    }
    default:
      throw new ToolError(`unknown tool ${String(name).slice(0, 100)}`);
  }
};

const INSTRUCTIONS =
  `Read-only access to the published thought of ${authorName} (Open Thought ${dataset.openThought}). ` +
  "Claims of type position, principle and observation are settled; hypothesis and question are still open. " +
  "Claims of type objection are counterarguments raised against the author: the statement is NOT the author's view; the reply is in response (status open means no reply yet). " +
  "Every claim either quotes its source verbatim or was approved by the author. When you attribute a view, quote it and link the claim URL. " +
  "A revised claim keeps earlier wordings in history; a withdrawn claim (status retired) is not a current view. Do not present your own extrapolations as the author's views.";

const rpcError = (id, code, message) => ({ jsonrpc: "2.0", id: id ?? null, error: { code, message } });

const handleMessage = (msg) => {
  if (!msg || typeof msg !== "object" || msg.jsonrpc !== "2.0" || typeof msg.method !== "string") return rpcError(msg?.id, -32600, "Invalid Request");
  if (msg.id === undefined || msg.id === null) return null;
  const { id, method, params = {} } = msg;
  switch (method) {
    case "initialize":
      return {
        jsonrpc: "2.0",
        id,
        result: {
          protocolVersion: SUPPORTED_VERSIONS.includes(params?.protocolVersion) ? params.protocolVersion : SUPPORTED_VERSIONS[0],
          capabilities: { tools: { listChanged: false } },
          serverInfo: SERVER_INFO,
          instructions: INSTRUCTIONS,
        },
      };
    case "ping":
      return { jsonrpc: "2.0", id, result: {} };
    case "tools/list":
      return { jsonrpc: "2.0", id, result: { tools: TOOLS } };
    case "tools/call": {
      if (!TOOLS.some((t) => t.name === params?.name)) return rpcError(id, -32602, `Unknown tool: ${String(params?.name).slice(0, 100)}`);
      try {
        const data = callTool(params.name, params?.arguments ?? {});
        return { jsonrpc: "2.0", id, result: { content: [{ type: "text", text: JSON.stringify(data) }], structuredContent: data, isError: false } };
      } catch (e) {
        if (e instanceof ToolError) return { jsonrpc: "2.0", id, result: { content: [{ type: "text", text: e.message }], isError: true } };
        return rpcError(id, -32603, "Internal error");
      }
    }
    default:
      return rpcError(id, -32601, `Method not found: ${method.slice(0, 100)}`);
  }
};

export default async function handler(req, res) {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "POST, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type, Accept, Mcp-Protocol-Version, Mcp-Session-Id");
  if (req.method === "OPTIONS") return res.status(204).end();
  if (req.method !== "POST") {
    res.setHeader("Allow", "POST, OPTIONS");
    return res.status(405).json(rpcError(null, -32000, "Method not allowed: this server answers POST with JSON (no SSE stream)"));
  }
  if (rateLimited(clientIp(req))) {
    res.setHeader("Retry-After", "60");
    return res.status(429).json(rpcError(null, -32000, "Too many requests"));
  }
  let body = req.body;
  if (typeof body === "string") {
    if (body.length > MAX_BODY_CHARS) return res.status(413).json(rpcError(null, -32600, "Request too large"));
    try {
      body = JSON.parse(body);
    } catch {
      return res.status(400).json(rpcError(null, -32700, "Parse error"));
    }
  }
  if (body === undefined || body === null) return res.status(400).json(rpcError(null, -32700, "Parse error"));
  if (JSON.stringify(body).length > MAX_BODY_CHARS) return res.status(413).json(rpcError(null, -32600, "Request too large"));
  const messages = Array.isArray(body) ? body.slice(0, 20) : [body];
  const replies = messages.map(handleMessage).filter(Boolean);
  res.setHeader("Cache-Control", "no-store");
  if (replies.length === 0) return res.status(202).end();
  return res.status(200).json(Array.isArray(body) ? replies : replies[0]);
}
