import { AIMODE_AVAILABLE_COUNTRIES } from "./aimode.schema";
import { AIOVERVIEW_AVAILABLE_COUNTRIES } from "./aioverview.schema";
import { BING_AIMODE_AVAILABLE_COUNTRIES } from "./bing-aimode.schema";
import { BING_AVAILABLE_COUNTRIES } from "./bing.schema";
import { CHATGPT_AVAILABLE_COUNTRIES } from "./chatgpt.schema";
import { COPILOT_AVAILABLE_COUNTRIES } from "./copilot.schema";
import { GEMINI_AVAILABLE_COUNTRIES } from "./gemini.schema";
import { GOOGLE_AVAILABLE_COUNTRIES } from "./google.schema";
import { GROK_AVAILABLE_COUNTRIES } from "./grok.schema";
import { META_AI_AVAILABLE_COUNTRIES } from "./meta-ai.schema";
import { PERPLEXITY_AVAILABLE_COUNTRIES } from "./perplexity.schema";

/**
 * The model keys accepted by GET /v1/countries?model=, in one place so the
 * API handler and the MCP server's tool enum can't drift apart. Adding an
 * engine here (key + countries entry) updates both.
 */
export const COUNTRY_MODELS = [
  "aimode",
  "aioverview",
  "bing",
  "bing_aimode",
  "chatgpt",
  "copilot",
  "gemini",
  "google",
  "grok",
  "meta_ai",
  "perplexity",
] as const;

export type CountryModel = (typeof COUNTRY_MODELS)[number];

export const MODEL_COUNTRIES: Record<CountryModel, string[]> = {
  aimode: AIMODE_AVAILABLE_COUNTRIES,
  aioverview: AIOVERVIEW_AVAILABLE_COUNTRIES,
  bing: BING_AVAILABLE_COUNTRIES,
  bing_aimode: BING_AIMODE_AVAILABLE_COUNTRIES,
  chatgpt: CHATGPT_AVAILABLE_COUNTRIES,
  copilot: COPILOT_AVAILABLE_COUNTRIES,
  gemini: GEMINI_AVAILABLE_COUNTRIES,
  google: GOOGLE_AVAILABLE_COUNTRIES,
  grok: GROK_AVAILABLE_COUNTRIES,
  meta_ai: META_AI_AVAILABLE_COUNTRIES,
  perplexity: PERPLEXITY_AVAILABLE_COUNTRIES,
};
