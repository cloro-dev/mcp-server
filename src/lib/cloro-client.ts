import {
  CREDITS_CHARGED_HEADER,
  CREDITS_REMAINING_HEADER,
} from "../schemas";

import { config } from "../config";


/** The error envelope cloro's API returns on the wire. */
interface ApiErrorResponse {
  success: false;
  error: {
    code: string;
    message: string;
    details?: unknown;
    timestamp: string;
  };
}

// Defensive view of the shared envelope: bodies from a proxy or load
// balancer in front of the API may not conform to it.
interface ApiErrorBody {
  error?: Partial<ApiErrorResponse["error"]>;
}

const TRY_LATER =
  "No credits were charged. Do not send the same call again at once. Try again in a few minutes.";
const RECONNECT =
  "Tell the user to reconnect the cloro connector and to select an organization on the consent screen.";
const CHECK_KEY =
  "Tell the user to check the cloro API key in the MCP server configuration. Keys are at https://dashboard.cloro.dev.";

/**
 * What an agent must do after each API error code. The client adds the hint
 * to the error text, so the agent gets it with the error. cloro's backend keeps
 * the source of this table, typed so that every API error code has an entry.
 * undefined: the MCP tools cannot get that code, or the API message is
 * sufficient.
 */
const ERROR_HINTS: Record<string, string | undefined> = {
  MISSING_API_KEY: CHECK_KEY,
  INVALID_API_KEY_FORMAT: CHECK_KEY,
  INVALID_OR_EXPIRED_API_KEY: CHECK_KEY,
  INVALID_OAUTH_TOKEN: RECONNECT,
  OAUTH_TOKEN_MISSING_ORGANIZATION: RECONNECT,
  OAUTH_ORGANIZATION_NOT_FOUND: RECONNECT,
  // Dashboard session tokens only.
  INVALID_SESSION_TOKEN: undefined,
  SESSION_MISSING_ORGANIZATION: undefined,
  SESSION_ORGANIZATION_NOT_FOUND: undefined,
  NOT_AUTHORIZED: undefined,
  VALIDATION_ERROR:
    "Correct the input that the details name, then call the tool again. If the country is not accepted, call list_countries with this engine as the model to get the countries that the engine serves.",
  MISSING_REQUIRED_FIELD: "Add the missing field, then call the tool again.",
  // get_google_product describes its 404 and 410 in its own description.
  RESOURCE_NOT_FOUND: undefined,
  // Async API only.
  RESOURCE_ALREADY_EXISTS: undefined,
  RESOURCE_CONFLICT: undefined,
  CONCURRENCY_LIMIT_EXCEEDED:
    "Your plan runs only details.limit scrape calls at the same time. No credits were charged. Wait until a running call ends, then send this call again. Send fewer calls in parallel.",
  // Async API only.
  QUEUE_LIMIT_EXCEEDED: undefined,
  RATE_LIMIT_EXCEEDED: "Wait one second, then send the call again.",
  MODEL_UNAVAILABLE: "Do not retry this engine. Use a different engine.",
  SERVICE_UNAVAILABLE: TRY_LATER,
  INTERNAL_SERVER_ERROR: `The API already retried this scrape up to 5 times. ${TRY_LATER} If the same prompt fails again, change the prompt or use a different engine.`,
  DATABASE_ERROR: TRY_LATER,
  EXTERNAL_SERVICE_ERROR: TRY_LATER,
  INSUFFICIENT_CREDITS:
    "Do not retry. Tell the user to add credits at https://dashboard.cloro.dev. get_credits shows the balance.",
  BILLING_SUSPENDED: "Do not retry. Tell the user.",
  // Dashboard only.
  ENTERPRISE_SUBSCRIPTION_LOCKED: undefined,
  // The caller closed the request, so no agent reads the error.
  REQUEST_CANCELED: undefined,
  // Async API only.
  DELIVERY_DEADLINE_EXCEEDED: undefined,
  PROMPT_REFUSED: "Change the prompt or use a different engine.",
};

export interface CloroResponse {
  body: unknown;
  credits?: {
    charged: number;
    remaining: number;
  };
}

/**
 * Thin HTTP client for the public cloro API. Holds the caller's API key and
 * forwards it as a Bearer token — auth, rate limiting, and credit billing all
 * happen in the API itself.
 */
export class CloroClient {
  constructor(private readonly apiKey: string) {}

  async get(path: string): Promise<CloroResponse> {
    return this.request("GET", path);
  }

  async post(path: string, body: unknown): Promise<CloroResponse> {
    return this.request("POST", path, body);
  }

  private async request(
    method: "GET" | "POST",
    path: string,
    body?: unknown,
  ): Promise<CloroResponse> {
    let response: Response;
    try {
      response = await fetch(new URL(path, config.apiUrl), {
        method,
        headers: {
          authorization: `Bearer ${this.apiKey}`,
          ...(body !== undefined ? { "content-type": "application/json" } : {}),
        },
        body: body !== undefined ? JSON.stringify(body) : undefined,
        signal: AbortSignal.timeout(config.requestTimeoutMs),
      });
    } catch (error) {
      if (error instanceof Error && error.name === "TimeoutError") {
        throw new Error(
          `cloro API request to ${path} timed out after ${config.requestTimeoutMs / 1000}s. Consider the async task API for long-running scrapes.`,
        );
      }
      throw new Error(
        `cloro API request to ${path} failed: ${error instanceof Error ? error.message : String(error)}`,
      );
    }

    const json: unknown = await response.json().catch(() => undefined);

    if (!response.ok) {
      const apiError = (json as ApiErrorBody | undefined)?.error;
      const hint = apiError?.code ? ERROR_HINTS[apiError.code] : undefined;
      throw new Error(
        `cloro API error ${response.status}${apiError?.code ? ` (${apiError.code})` : ""}: ${apiError?.message ?? "request failed"}${apiError?.details ? ` — ${JSON.stringify(apiError.details)}` : ""}${hint ? `\nWhat to do: ${hint}` : ""}`,
      );
    }

    // The credits middleware sets both headers together on billable (monitor)
    // endpoints; reference endpoints set neither.
    const charged = response.headers.get(CREDITS_CHARGED_HEADER);
    const remaining = response.headers.get(CREDITS_REMAINING_HEADER);
    return {
      body: json,
      credits:
        charged !== null && remaining !== null
          ? { charged: Number(charged), remaining: Number(remaining) }
          : undefined,
    };
  }
}
