# cloro MCP Server

A [Model Context Protocol (MCP) server](https://cloro.com/docs/integrations/mcp) for [cloro](https://cloro.com), the API for AI answers. It gives Claude, Codex, Cursor and any MCP client the answers and results of nine engines: ChatGPT, Google Search, Google News, Google AI Overview, Google AI Mode, Gemini, Bing Search, Bing AI Mode (Copilot Search in Bing) and Meta AI. Ask your agent *"compare Google's top results for best LLM scraping API with ChatGPT's answer"* and it calls cloro and reasons over the parsed results and cited sources.

Runs hosted at `mcp.cloro.dev`, or locally over stdio.

## How do you connect an agent to the cloro MCP server?

In Claude, you sign in with OAuth and do not need a key:

1. Go to **Customize → Connectors** and select **Add custom connector**.
2. Enter `https://mcp.cloro.dev/mcp`. Under **Authentication**, choose **Sign in when needed**.
3. Ask Claude to use a cloro tool. Sign in to cloro and select the organization whose credits pay for the calls.

Other clients use a cloro API key from the [dashboard](https://dashboard.cloro.com). The hosted server speaks Streamable HTTP. Put the key in the URL path so it works in clients that cannot set custom headers:

```json
{
  "mcpServers": {
    "cloro": {
      "type": "http",
      "url": "https://mcp.cloro.dev/YOUR_CLORO_API_KEY/mcp"
    }
  }
}
```

If your client can set headers, use `https://mcp.cloro.dev/mcp` with `Authorization: Bearer YOUR_CLORO_API_KEY`. In Claude Code:

```bash
claude mcp add --transport http cloro https://mcp.cloro.dev/YOUR_CLORO_API_KEY/mcp
```

### In Cursor

This repo is also a Cursor plugin. Install it from the Cursor marketplace, or point Cursor at the repo, and Cursor prompts for one variable:

| Variable | Value |
| --- | --- |
| `CLORO_API_KEY` | Your key from the [dashboard](https://dashboard.cloro.com) |

Cursor stores the key on its side and sends it as `Authorization: Bearer`, so the key stays out of the URL and out of the repo. The manifest is `.cursor-plugin/plugin.json` and the server definition is `mcp.json`.

### Running it yourself

```bash
npm install
npm run build
MCP_TRANSPORT=stdio CLORO_API_KEY=your_key node dist/index.js
```

`MCP_TRANSPORT` is `http` (default) or `stdio`. In stdio mode the client spawns the process and the key comes from `CLORO_API_KEY`; in http mode keys arrive per request and no key is configured on the server. `PORT` defaults to `8095` and `CLORO_API_URL` to `https://api.cloro.dev`.

OAuth is off unless you set `CLERK_ISSUER`. The hosted server sets it to `https://clerk.cloro.com`. `api.cloro.dev` accepts only tokens from that issuer, so a self-hosted server that forwards to it must use the same value. `MCP_PUBLIC_URL` (default `https://mcp.cloro.dev`) sets the resource URL in the protected resource metadata.

## What tools does it expose?

| Tool | Endpoint |
| --- | --- |
| `scrape_chatgpt` | [`POST /v1/monitor/chatgpt`](https://cloro.com/docs/api-reference/endpoint/monitor-chatgpt) |
| `scrape_gemini` | [`POST /v1/monitor/gemini`](https://cloro.com/docs/api-reference/endpoint/monitor-gemini) |
| `scrape_google_ai_mode` | [`POST /v1/monitor/aimode`](https://cloro.com/docs/api-reference/endpoint/monitor-aimode) |
| `scrape_bing_aimode` | [`POST /v1/monitor/bing/aimode`](https://cloro.com/docs/api-reference/endpoint/monitor-bing-aimode) |
| `scrape_meta_ai` | [`POST /v1/monitor/meta-ai`](https://cloro.com/docs/api-reference/endpoint/monitor-meta-ai) |
| `scrape_google` | [`POST /v1/monitor/google`](https://cloro.com/docs/api-reference/endpoint/monitor-google) |
| `scrape_bing` | [`POST /v1/monitor/bing`](https://cloro.com/docs/api-reference/endpoint/monitor-bing) |
| `scrape_google_news` | [`POST /v1/monitor/google/news`](https://cloro.com/docs/api-reference/endpoint/monitor-google-news) |
| `resolve_google_redirect` | [`POST /v1/monitor/google/goto`](https://cloro.com/docs/api-reference/endpoint/google/resolve-goto) |
| `get_google_product` | [`POST /v1/monitor/google/product`](https://cloro.com/docs/api-reference/endpoint/google/product) |
| `list_countries` | [`GET /v1/countries`](https://cloro.com/docs/api-reference/endpoint/countries) |
| `list_states` | [`GET /v1/states`](https://cloro.com/docs/api-reference/endpoint/states) |
| `get_credits` | [`GET /v1/credits`](https://cloro.com/docs/api-reference/endpoint/get-credits) |

The assistant tools take a `prompt` and a `country` (ISO 3166-1 alpha-2), plus an optional `state` for US state-level targeting. The Google tools take `gl` for the result geography and an optional `hl` for the interface language; `country` still works as a deprecated alias for `gl`. `scrape_google_ai_mode` targets sub-country with `location` or `uule` rather than `state`. `scrape_google` runs either from a `query` plus `gl`, or from a complete `google.com/search` URL that carries the query and pagination itself, and accepts `include.aioverview` for Google's AI Overview. `scrape_bing` takes a `query` and a `country`, which picks Bing's market, plus an optional `pages` and `first`. It has no `state` or `device` option, and accepts `include.aioverview` for Bing's AI Overview. Every tool takes an optional `include` object for heavier payload fields; leave it unset for the leanest response.

A Google result `link` can come back empty, or as a `google.com/goto` URL, with a `redirectLink` beside it. Pass the `redirectLink` to `resolve_google_redirect` to get the destination.

A shopping card or inline product from `scrape_google` or `scrape_google_ai_mode` can carry a `productResultToken`. Pass it to `get_google_product` within 5 minutes of that scrape to get the full product: offers, images, specifications and reviews.

There is no Grok tool. Grok is discontinued: grok.com shows a sign-up wall to logged-out visitors, and the cloro API rejects Grok calls with a `400` (`MODEL_UNAVAILABLE`).

There are no Copilot or Perplexity tools. Both are discontinued: they block access for logged-out sessions, and the cloro API rejects their calls with a `400` (`MODEL_UNAVAILABLE`). These calls cost no credits.

## How it works

The server holds no business logic and no secrets. Each request forwards the caller's own credential, an API key or an OAuth access token, to `api.cloro.dev` as a Bearer token, so authentication, credit billing, rate limiting and concurrency are all enforced by the API rather than here. In http mode every POST builds a fresh server and transport bound to that caller's credential, which is why one deployment serves everyone with no session state.

`initialize` and `tools/list` answer without a credential, so a client can list the tools before sign-in. The first `tools/call` without one returns `401` with a `WWW-Authenticate` header that points at `/.well-known/oauth-protected-resource/mcp`. An OAuth client reads the authorization server from there and runs the flow. The server checks a token's signature against the issuer's public JWKS (code in `src/oauth-tokens/`), so it needs no Clerk secret.

Tool input schemas are the same zod schemas the API validates with, vendored into `src/schemas/` from cloro's backend. They are copied rather than imported because that package is not published. The [API reference](https://cloro.com/docs/api-reference/introduction) is authoritative if the two ever disagree.

## FAQ

### Do I need to self-host this?

No. `mcp.cloro.dev` is hosted and is the path most people should take. This repo exists so you can read what runs, and self-host if your setup calls for it.

### Does it cost credits?

Yes. The scrape tools call the sync API, so each call costs the API rate plus a 2-credit sync surcharge. For example, a ChatGPT call costs 7 credits (5 + 2). Each tool description states its cost, and each result returns the credits charged and remaining. `get_google_product` costs 1 credit plus the surcharge, and only when the product is returned. `resolve_google_redirect` costs 0.1 credits, with no surcharge, and only when the link resolves. `get_credits`, `list_countries` and `list_states` charge nothing. See [pricing](https://cloro.com/pricing/).

### Why is my API key in the URL?

Because several MCP clients cannot set custom headers. If yours can, use the `Authorization` header form instead and keep the key out of the path. If your client supports OAuth, use that and there is no key at all. The URL path accepts API keys only, never OAuth tokens.

### What is the request timeout?

320 seconds. Sync scrapes can take up to five minutes server-side, so the client budget leaves headroom. Many MCP clients stop a tool call after 60 seconds. If your client sends a progress token, the server sends a progress notification every 20 seconds while a scrape tool waits. Set your client to reset its timeout on progress, and it waits for the answer. For long-running batches use the [async task API](https://cloro.com/docs/api-reference/endpoint/create-async-task) rather than MCP.

### Are there agent skills for cloro?

Yes. [cloro-dev/skills](https://github.com/cloro-dev/skills) has one skill per surface (ChatGPT, Gemini, Google AI Mode, Google AI Overview, Google Search, Google News) and skills for SERP research, LLM answer monitoring and AI visibility tracking. Install them with `npx skills add cloro-dev/skills`. The skills tell the agent which tool or endpoint to call, what it costs, and how to read the result. They work with this server or with the REST API.

## Learn more

- **Integration guide:** [cloro.com/docs/integrations/mcp](https://cloro.com/docs/integrations/mcp)
- **API reference:** [cloro.com/docs](https://cloro.com/docs/api-reference/introduction)
- **Agent skills:** [github.com/cloro-dev/skills](https://github.com/cloro-dev/skills)

## License

MIT. See [LICENSE](./LICENSE).
