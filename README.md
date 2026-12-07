# Open Thought

Publish what you think as data that people and AI can read and quote correctly: each claim with a verbatim source, the strongest objections with your replies, and every change of mind with its reason. It comes with a read-only MCP server, so an AI agent asked "what does this person think about X?" can look it up instead of guessing.

自分の思想を、人と AI が正しく引用できるデータとして公開するための仕様と雛形です。命題ごとに出典の原文、向けられた反論とあなたの応答、考えを改めた理由を残し、MCP サーバーで AI エージェントから引けるようにします。

- Spec / 仕様: [spec/](spec/)
- First site / 最初の公開例: [gyact-tech.com/thought](https://www.gyact-tech.com/thought) (MCP: `https://www.gyact-tech.com/mcp`)

## Start with three lines / まず 3 行から

Pick one thing you think. Write the most painful objection to it, and your reply. Post the three lines with **#OpenThought**.

考えを 1 つ選び、いちばん痛い反論と、それへの自分の応答を書いて、**#OpenThought** を付けて投稿する。

```
考え：
いちばん痛い反論：
それへの応答：
#OpenThought
```

The three lines map to one claim in `thought.md` (`statement`, an `objection` with `responds_to`, and its `response`). When you have a few, publish them below.

## Publish yours / 公開する

1. Use this repository as a template (GitHub: **Use this template**). / この repo をテンプレートとして複製する。
2. Rewrite `thought.md`. It holds 6 real claims by Yukito Go as an example; replace them with yours. / `thought.md` を書き換える (見本の 6 件は郷由稀斗の実際の命題なので、全部あなたのものに置き換える)。
   The build runs on localhost with the example, but refuses to deploy anywhere else until the example is replaced, so nobody publishes his thought under another address. / 見本のままでも手元では動くが、ほかの場所へのデプロイは書き換えるまで止まる (本人以外の場所に本人の思想が載らないように)。
3. Check that every quote appears in its source / 引用が出典にそのままあるか確かめる:
   ```sh
   npm run check
   ```
4. Import the repository on Vercel. No settings are needed. / Vercel に取り込む (設定は要らない)。

   [![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2FGYact%2Fopen-thought)

Your site then serves `/` (a readable page), `/thought.json`, `/thought.md`, `/llms.txt`, `/.well-known/open-thought.json` and `/mcp`.

### Writing `thought.md`

```
## room-should-grow
type: position
statement: AIが時間と手間を引き受けた分だけ、人間にしか持てない余白・感性・意識が広がるべきだ。
statement@en: For every hour and every chore AI takes on, the room ... should grow.
source: https://www.gyact-tech.com/essays/technohumanism
quote: AIが時間と手間を引き受けた分だけ、人間にしか持てない余白・感性・意識が広がるべきだ
since: 2026-11-09
```

- `type`: `position`, `principle`, `observation`, `hypothesis`, `question` or `objection`.
- `source` + `quote` (the sentence copied exactly), or `approved: YYYY-MM-DD` for a claim you approve without a written source.
- An objection adds `responds_to: <id>` and, once you reply, `response:` and `response_quote:`.
- Changed your mind? Keep the id, write the new `statement`, and add `was: <old statement> | until: YYYY-MM-DD | reason: <why>`.
- Gave it up? Add `retired: YYYY-MM-DD | reason: <why> | replaced_by: <id>`. Do not delete it.

### Connect from an AI client

```sh
claude mcp add --transport http thought https://<your-site>/mcp
```

### Be found with everyone else

Add your `/.well-known/open-thought.json` to [Open Thought Hub](https://github.com/GYact/open-thought-hub) by pull request. To read everyone at once: `claude mcp add --transport http open-thought https://openthought.gyact-tech.com/mcp`. The hub is one MCP server that searches and compares everyone registered, so people who add it once can find your positions next to others.

公開したら [Open Thought Hub](https://github.com/GYact/open-thought-hub) の `sites.json` に自分の発見口を足すと、ハブ 1 本を足した人の AI から、ほかの人と並べて引かれるようになります。

## Sites using Open Thought

| Who | Page | MCP |
|---|---|---|
| Yukito Go (郷由稀斗) | [gyact-tech.com/thought](https://www.gyact-tech.com/thought) | `https://www.gyact-tech.com/mcp` |

Published yours? Add a row by pull request.

## License

The template code is MIT. The specification in `spec/` is CC BY 4.0. The example claims in `thought.md` are © Yukito Go, CC BY 4.0.
