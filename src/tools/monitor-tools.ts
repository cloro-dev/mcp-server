import {
  aimodeSchema,
  bingAimodeSchema,
  bingSchema,
  chatgptSchema,
  geminiSchema,
  googleNewsSchema,
  googleGotoSchema,
  googleProductSchema,
  googleSchema,
  metaAiSchema,
} from "../schemas";
import { z } from "zod";

import { BASE_READ_ONLY_ANNOTATIONS, toolMeta } from "../lib/annotations";
import { describeFields } from "../lib/describe-fields";
import { observeToolCall } from "../lib/metrics";
import { toolResult } from "../lib/tool-result";

import type { CloroClient } from "../lib/cloro-client";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";

const COUNTRY_DOC =
  'ISO 3166-1 alpha-2 country code to geo-target the request from (e.g. "US"). Use list_countries to see supported codes per model.';
const STATE_DOC =
  'Optional state code for state-level targeting (e.g. "CA" when country is "US"). Only some countries support this — call list_states for the supported countries and their codes.';
const INCLUDE_DOC =
  "Optional flags for heavier payload fields, each off by default: markdown (the answer rendered as markdown), html (the answer page HTML), rawResponse (the engine's unprocessed response payload). Leave unset for the leanest response.";
const AIMODE_INCLUDE_DOC =
  "Optional flags for heavier payload fields, each off by default: markdown (the answer rendered as markdown), html (the answer page HTML). Leave unset for the leanest response.";
const BING_AIMODE_INCLUDE_DOC =
  "Optional flags for heavier payload fields, each off by default: markdown (the answer rendered as markdown), html (a CDN URL of the rendered Bing page). Leave unset for the leanest response.";
const BING_AIMODE_PROMPT_DOC =
  "The prompt to submit to Bing AI Mode. The maximum is 3,500 characters after URL encoding, so non-Latin scripts get fewer characters.";
const META_AI_INCLUDE_DOC =
  "Optional flags for heavier payload fields, each off by default: markdown (the answer rendered as markdown), html (a CDN URL of the answer page as Meta AI draws it). Leave unset for the leanest response.";
const NEWS_INCLUDE_DOC =
  "Optional flag, off by default: html (the result page HTML). Leave unset for the leanest response.";
const CHATGPT_INCLUDE_DOC =
  "Optional flags for heavier payload fields, each off by default: markdown (the answer rendered as markdown), html (the answer page HTML), rawResponse (the engine's unprocessed response payload), searchQueries (the web searches ChatGPT issued while answering), ads and shopping (sponsored and product results; ChatGPT tends to serve ads on follow-up prompts, so pass prompt as an array to see them), productDetails (the What to know summary and reviews of each product; needs shopping, and has no effect without it). Leave unset for the leanest response.";
const CHATGPT_PROMPT_DOC =
  "The prompt to submit to ChatGPT, or an array of up to 5 prompts asked in order as follow-ups in the same conversation (1 extra credit per prompt after the first). An array returns an array of results, one per prompt.";
const CHATGPT_LEGACY_DOC =
  "Serve ChatGPT's desktop UI instead of the default mobile-web UI. Defaults to false.";
const CHATGPT_DISABLE_WEB_SEARCH_DOC =
  "Stop cloro from forcing web search, to get the answer ChatGPT gives on its own. ChatGPT then searches only when it decides to, so expect empty sources, citationPills and searchQueries. Defaults to false (web search forced). Same cost.";

// googleSchema is a ZodPipe (object -> transform) since url-mode decomposition
// (ENG-536); the tool advertises the pipe's input object, minus the internal
// datacenter flag. Filtering the shape avoids .omit(), which Zod rejects on
// refined objects.
const GOOGLE_INPUT_SHAPE = Object.fromEntries(
  Object.entries(googleSchema.in.shape).filter(([key]) => key !== "datacenter"),
) as Omit<typeof googleSchema.in.shape, "datacenter">;

const promptDoc = (engine: string) => `The prompt to submit to ${engine}.`;
const QUERY_DOC = "The search query.";
const LOCATION_DOC =
  'Optional location name to target search results (e.g. "Austin, Texas, United States"). Mutually exclusive with uule.';
const UULE_DOC =
  "Optional Google UULE location parameter. Mutually exclusive with location.";
const HL_DOC =
  'Optional Google interface-language code, sent as hl (e.g. "de", "pt-br"). Defaults to the language derived from gl — set it when the geography\'s dominant language is not the one you want.';
const GL_DOC =
  'ISO 3166-1 alpha-2 code for the result geography, sent to Google as gl (e.g. "us"). Use list_countries to see supported codes per model.';
// Only the Google-family tools deprecate `country`; the prompt engines still
// take it as their only geo field, so they keep COUNTRY_DOC unchanged.
const GOOGLE_COUNTRY_DOC =
  COUNTRY_DOC +
  " Deprecated — use gl instead; country is kept for compatibility and must not disagree with gl.";
const DEVICE_DOC = "Device type to emulate. Defaults to desktop.";
const GOOGLE_DEVICE_DOC =
  "Device to emulate: desktop, mobile, ios (Safari on iPhone), or android (Chrome on Android). mobile is an alias for android. Defaults to desktop.";
const PAGES_DOC = "Number of result pages to fetch (1-10). Defaults to 1.";
// Since 2026-12-16 Google asks for sign-in on result page 4 and later.
const GOOGLE_PAGES_DOC =
  "Number of result pages to fetch. Defaults to 1. Without infiniteScroll, 1-3 on every device: Google asks for sign-in on page 4 and later, so a request past result 30 is rejected. With infiniteScroll on a phone, 1-10.";
const GOOGLE_INFINITE_SCROLL_DOC =
  "Optional, phones only (device mobile, ios or android; desktop is rejected). Loads pages 2 to pages below page 1, as Google's phone page does when you press \"More search results\", and returns them as one page. This is the only way to get results past page 3. Every result has page 1 and position counts on from 1. In url mode, depth comes from the URL's num, and a start above 0 is rejected. Costs the same as the same number of pages.";

// Costs from @repo/billing and guides/providers.mdx: update when prices change.
const SYNC_SURCHARGE = 2;
const costDoc = (base: number, addOns?: string) =>
  ` Costs ${base + SYNC_SURCHARGE} credits (${base} base + ${SYNC_SURCHARGE} sync surcharge)${addOns ? `; ${addOns}` : ""}.`;
const STATE_COST = "a state adds 2";
const PAGES_COST = "each page after the first adds 2";

interface MonitorTool {
  name: string;
  path: string;
  title: string;
  description: string;
  inputSchema: z.ZodRawShape;
}

// Every monitor tool reads from a live external engine, hence `openWorldHint`.
// Not idempotent: each call re-scrapes and charges credits again.
const SCRAPE_ANNOTATIONS = {
  ...BASE_READ_ONLY_ANNOTATIONS,
  openWorldHint: true,
} as const;

// Passing a raw `.shape` to the SDK drops the schemas' cross-field
// superRefine checks (state requires country "US", query/url exclusivity),
// so those arrive as API validation errors rather than client-side ones.

/** The prompt-in/answer-out engines share everything but the engine name. */
const promptEngineTool = (tool: {
  name: string;
  path: string;
  title: string;
  engine: string;
  shape: z.ZodRawShape;
  cost: string;
  description?: string;
  extraDocs?: Record<string, string>;
}): MonitorTool => ({
  name: tool.name,
  path: tool.path,
  title: tool.title,
  description:
    (tool.description ??
      `Submit a prompt to ${tool.engine} from a chosen country (and optionally US state) and return the answer with cited sources. Use this to see how ${tool.engine} answers a prompt and which brands/sources it mentions.`) +
    tool.cost,
  inputSchema: describeFields(tool.shape, {
    prompt: promptDoc(tool.engine),
    country: COUNTRY_DOC,
    state: STATE_DOC,
    include: INCLUDE_DOC,
    ...tool.extraDocs,
  }),
});

const MONITOR_TOOLS: MonitorTool[] = [
  promptEngineTool({
    name: "scrape_chatgpt",
    path: "/v1/monitor/chatgpt",
    title: "Scrape ChatGPT",
    engine: "ChatGPT",
    description:
      "Submit a prompt to ChatGPT from a chosen country (and optionally US state) and return the full answer: text, cited sources, and optionally markdown, search queries, shopping results, and ads. Use this to see how ChatGPT answers a prompt and which brands/sources it mentions.",
    shape: chatgptSchema.shape,
    cost: costDoc(
      5,
      `include.shopping adds 0.5 for each product whose offers load; include.productDetails adds 2; each prompt after the first adds 1; ${STATE_COST}`,
    ),
    extraDocs: {
      prompt: CHATGPT_PROMPT_DOC,
      include: CHATGPT_INCLUDE_DOC,
      legacy: CHATGPT_LEGACY_DOC,
      disableWebSearch: CHATGPT_DISABLE_WEB_SEARCH_DOC,
    },
  }),
  promptEngineTool({
    name: "scrape_gemini",
    path: "/v1/monitor/gemini",
    title: "Scrape Google Gemini",
    engine: "Google Gemini",
    shape: geminiSchema.shape,
    cost: costDoc(4, STATE_COST),
  }),
  promptEngineTool({
    name: "scrape_bing_aimode",
    path: "/v1/monitor/bing/aimode",
    title: "Scrape Bing AI Mode",
    engine: "Bing AI Mode",
    description:
      "Submit a prompt to Bing AI Mode from a chosen country (and optionally US state) and return the answer text, cited sources and inline citation pills. Use this to see how Bing AI Mode answers a prompt and which brands/sources it mentions.",
    shape: bingAimodeSchema.shape,
    cost: costDoc(4, STATE_COST),
    extraDocs: {
      prompt: BING_AIMODE_PROMPT_DOC,
      include: BING_AIMODE_INCLUDE_DOC,
    },
  }),
  promptEngineTool({
    name: "scrape_meta_ai",
    path: "/v1/monitor/meta-ai",
    title: "Scrape Meta AI",
    engine: "Meta AI",
    description:
      "Submit a prompt to Meta AI (meta.ai, logged out) from a chosen country (and optionally US state) and return the answer text, cited sources and inline citation pills. Use this to see how Meta AI answers a prompt and which brands/sources it mentions.",
    shape: metaAiSchema.shape,
    cost: costDoc(4, STATE_COST),
    extraDocs: { include: META_AI_INCLUDE_DOC },
  }),
  {
    name: "scrape_google_ai_mode",
    path: "/v1/monitor/aimode",
    title: "Scrape Google AI Mode",
    description:
      "Submit a prompt to Google AI Mode from a chosen country and return the AI answer with cited sources. Supports location or UULE targeting and desktop/mobile emulation. An entry in shoppingCards or inlineProducts can carry a productResultToken; pass it to get_google_product within 5 minutes to get the full product." +
      costDoc(4),
    // aimodeSchema is a ZodPipe (object -> transform) since geo
    // normalization; the tool advertises the pipe's input object.
    inputSchema: describeFields(aimodeSchema.in.shape, {
      prompt: promptDoc("Google AI Mode"),
      country: GOOGLE_COUNTRY_DOC,
      gl: GL_DOC,
      hl: HL_DOC,
      location: LOCATION_DOC,
      uule: UULE_DOC,
      device: DEVICE_DOC,
      include: AIMODE_INCLUDE_DOC,
    }),
  },
  {
    name: "scrape_google",
    path: "/v1/monitor/google",
    title: "Scrape Google Search",
    description:
      "Run a Google search from a chosen country and return organic results, with optional AI Overview extraction (include.aioverview) and People-Also-Ask AI answers (include.paaAioverview). Two modes: structured (query + gl, with optional location/uule/pages) or url (a complete google.com/search URL that owns query, location, and pagination). Supports desktop, mobile, iOS, and Android emulation and multi-page results: up to 3 pages, or up to 10 with infiniteScroll on a phone. A result link can come back empty with a redirectLink beside it; pass the redirectLink to resolve_google_redirect to get the destination. An entry in shoppingCards or aioverview.inlineProducts can carry a productResultToken; pass it to get_google_product within 5 minutes to get the full product." +
      costDoc(
        3,
        `include.aioverview and/or include.paaAioverview add 2 once; ${PAGES_COST}`,
      ),
    inputSchema: describeFields(GOOGLE_INPUT_SHAPE, {
      query: "The search query. Required unless url is provided.",
      url: "A complete google.com/search URL to fetch instead of building one from structured fields. When set, query/location/uule/pages must be omitted (the URL owns them); gl and hl are read from the URL's gl/hl parameters; an explicit gl or hl must agree with the URL's copy.",
      country: GOOGLE_COUNTRY_DOC,
      gl:
        GL_DOC +
        " Required in query mode; in url mode it is read from the URL's gl parameter unless supplied here, and an explicit value wins.",
      hl:
        HL_DOC +
        " In url mode it is read from the URL's hl parameter unless supplied here, and an explicit value wins.",
      location: LOCATION_DOC,
      uule: UULE_DOC,
      device: GOOGLE_DEVICE_DOC,
      pages: GOOGLE_PAGES_DOC,
      infiniteScroll: GOOGLE_INFINITE_SCROLL_DOC,
      udm: "Optional. Set to 14 to search Google's Web tab, which lists web results only. No other value is accepted. In url mode, udm=14 inside the URL does the same.",
      include:
        "Optional flags. Set aioverview: true to extract Google's AI Overview (or { markdown: true } for markdown), paaAioverview: true to hydrate AI answers in People Also Ask. Leave unset for organic results only.",
    }),
  },
  {
    name: "scrape_bing",
    path: "/v1/monitor/bing",
    title: "Scrape Bing Search",
    description:
      "Run a Bing search from a chosen country and return organic results and ads, with optional extraction of Bing's AI Overview (include.aioverview), the AI summary at the top of the results page. The country picks Bing's market. There is no state or device option. The result has the same shapes as scrape_google: organicResults, ads and aioverview. ads costs no extra credits and is absent when the page has none." +
      costDoc(3, "each page after the first adds 2; include.aioverview adds 2"),
    inputSchema: describeFields(bingSchema.shape, {
      query:
        "The search query. The maximum is 3,500 characters after URL encoding, so non-Latin scripts get fewer characters.",
      country: COUNTRY_DOC,
      pages: PAGES_DOC,
      first:
        "The result to start at, as in Bing's own first parameter (1 is the first result). Bing shows its AI Overview only on its first page, so a value above 1 returns none.",
      include:
        "Optional flags, each off by default. Set aioverview: true to extract Bing's AI Overview (or { markdown: true } to also get it as markdown), html: true to get a URL of each rendered results page. Leave unset for organic results and ads only.",
    }),
  },
  {
    name: "scrape_google_news",
    path: "/v1/monitor/google/news",
    title: "Scrape Google News",
    description:
      "Run a Google News search from a chosen country and return news results. Supports desktop, mobile, iOS, and Android emulation and multi-page results." +
      costDoc(3, PAGES_COST),
    // googleNewsSchema is a ZodPipe (object -> transform) since geo
    // normalization; the tool advertises the pipe's input object.
    inputSchema: describeFields(googleNewsSchema.in.shape, {
      query: QUERY_DOC,
      country: GOOGLE_COUNTRY_DOC,
      gl: GL_DOC,
      hl: HL_DOC,
      device: GOOGLE_DEVICE_DOC,
      pages: PAGES_DOC,
      include: NEWS_INCLUDE_DOC,
    }),
  },
  {
    name: "resolve_google_redirect",
    path: "/v1/monitor/google/goto",
    title: "Resolve a Google redirect link",
    description:
      "Resolve one Google redirect link to its destination URL. Use it when a link or url field from scrape_google, scrape_google_news or scrape_google_ai_mode is empty, missing, or a google.com/goto URL: pass that result's redirectLink. Returns { url }. Most links resolve in less than 1 second. Some take up to 5 minutes (300 s), because Google holds the link. This wait is normal, not a fault. If the call times out, continue without the destination, or retry it later. A link that does not resolve returns a 502; retry it later. Costs 0.1 credits; a link that does not resolve costs nothing.",
    inputSchema: describeFields(googleGotoSchema.shape, {
      url: "The redirectLink value: an absolute https://www.google.com/goto?url=... or https://www.google.com/url?... link.",
    }),
  },
  {
    name: "get_google_product",
    path: "/v1/monitor/google/product",
    title: "Get a Google product",
    description:
      "Get the full details of one Google shopping product: merchant offers, images, description, specifications, reviews and related products. Pass a productResultToken from scrape_google (result.shoppingCards[] or result.aioverview.inlineProducts[]) or scrape_google_ai_mode (result.shoppingCards[] or result.inlineProducts[]). A token lasts at most 5 minutes from the scrape that issued it, so call this tool directly after that scrape. Returns result.productResults with one product. A 410 (productResultTokenExpired) means the token expired: run the scrape again to get a new token. A 404 (productResultTokenUnknown) means the token is not recognized. A 502 means Google returned no usable product data." +
      costDoc(1, "charged only when the product is returned"),
    inputSchema: describeFields(googleProductSchema.shape, {
      productResultToken:
        "The productResultToken value from a shopping card or inline product of a scrape_google or scrape_google_ai_mode result. Send it unchanged.",
    }),
  },
];

export function registerMonitorTools(
  server: McpServer,
  client: CloroClient,
): void {
  for (const tool of MONITOR_TOOLS) {
    server.registerTool(
      tool.name,
      {
        title: tool.title,
        description: tool.description,
        inputSchema: tool.inputSchema,
        annotations: SCRAPE_ANNOTATIONS,
        _meta: toolMeta(),
      },
      (args: Record<string, unknown>) =>
        observeToolCall(tool.name, async () => {
          const { body, credits } = await client.post(tool.path, args);
          const result = (body as { result?: unknown })?.result ?? body;
          return toolResult({ result, credits });
        }),
    );
  }
}
