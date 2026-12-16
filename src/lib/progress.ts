import type { RequestHandlerExtra } from "@modelcontextprotocol/sdk/shared/protocol.js";
import type {
  ServerNotification,
  ServerRequest,
} from "@modelcontextprotocol/sdk/types.js";

/** The time between two progress notifications of one tool call. */
export const PROGRESS_INTERVAL_MS = 20_000;

/**
 * Run `fn`. While it runs, send a progress notification at each
 * PROGRESS_INTERVAL_MS, if the client sent a progressToken.
 *
 * Many MCP clients stop a call after 60 s with "Request timed out". A scrape
 * or a /goto call can take up to 5 minutes. A client that resets its timeout
 * on progress then waits for the API answer.
 */
export async function withProgress<T>(
  extra: RequestHandlerExtra<ServerRequest, ServerNotification>,
  fn: () => Promise<T>,
): Promise<T> {
  const progressToken = extra._meta?.progressToken;
  if (progressToken === undefined) return fn();

  let progress = 0;
  const timer = setInterval(() => {
    progress += 1;
    // A failed notification must not stop the tool call.
    extra
      .sendNotification({
        method: "notifications/progress",
        params: {
          progressToken,
          progress,
          message: `Waiting for the cloro API (${(progress * PROGRESS_INTERVAL_MS) / 1000} s)`,
        },
      })
      .catch(() => undefined);
  }, PROGRESS_INTERVAL_MS);
  try {
    return await fn();
  } finally {
    clearInterval(timer);
  }
}
