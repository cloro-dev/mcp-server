import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";

import { CloroClient } from "./lib/cloro-client";
import { registerMonitorTools } from "./tools/monitor-tools";
import { registerReferenceTools } from "./tools/reference-tools";

/**
 * Build an MCP server bound to one caller's API key. The server is a thin
 * wrapper over the public cloro API — auth, rate limiting, credits, and
 * concurrency are all enforced by the API itself.
 */
const INSTRUCTIONS = `cloro scrapes AI answer engines (ChatGPT, Gemini, Google AI Mode, Bing AI Mode, Meta AI), Google Search and News, and Bing Search, geo-targeted by country.

Costs: every scrape tool calls the sync API and costs its base credits, plus any add-ons, plus a 2-credit sync surcharge. Each tool description states its cost. Each result carries credits.charged and credits.remaining. list_countries, list_states and get_credits are free. resolve_google_redirect costs 0.1 credits, with no sync surcharge. get_google_product costs 1 credit plus the sync surcharge. A call that fails costs no credits.

Concurrency: an account runs only a limited number of scrape calls at the same time. The free plan allows 1. Paid plans allow more. A call above the limit fails with 429 CONCURRENCY_LIMIT_EXCEEDED, and its details give the limit. Send scrape calls one at a time unless you know that the limit is higher.

Errors: each tool error ends with a "What to do" line. Do what it says. Do not retry a 422 PROMPT_REFUSED: the engine refuses that prompt every time. All error codes: https://cloro.dev/docs/guides/error-handling.

Large or long-running jobs: these tools wait for the answer, up to about 5 minutes per call. For many prompts, or for scheduled runs, use the async API (POST /v1/async/task and /v1/async/task/batch, https://cloro.dev/docs) directly instead. It has no sync surcharge and returns results by webhook or polling.

Empty links: a Google result link can come back empty, missing, or as a google.com/goto URL, with a redirectLink beside it. Pass that redirectLink to resolve_google_redirect to get the destination. Do not open a /goto URL yourself.

Product details: a Google or AI Mode shopping card or inline product can carry a productResultToken. Pass it to get_google_product within 5 minutes of the scrape that returned it. A 410 means the token expired; run the scrape again for a new token.`;

export function buildServer(apiKey: string): McpServer {
  const server = new McpServer(
    {
      name: "cloro",
      version: "0.10.1",
    },
    { instructions: INSTRUCTIONS },
  );

  const client = new CloroClient(apiKey);
  registerMonitorTools(server, client);
  registerReferenceTools(server, client);

  return server;
}
