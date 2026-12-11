import { randomBytes, timingSafeEqual } from "node:crypto";
import { createServer } from "node:http";
import type { IncomingMessage, Server, ServerResponse } from "node:http";
import { CliFailureError, createFailure } from "#core/cli-failure";
import { parseCallbackOutcome } from "#core/parse-callback-outcome";
import { renderCallbackPage } from "#core/render-callback-page";

const LOOPBACK_ADDRESS = "127.0.0.1";
const CALLBACK_PATH = "/callback";
// Must equal redirect_uris in the client document the gateway serves (mcp-gateway internal/gateway/oauth_cli_client.go).
// An authorization server matches a loopback redirect without a port against any port (RFC 8252 section 7.3).
export const REGISTERED_REDIRECT_URL = `http://${LOOPBACK_ADDRESS}${CALLBACK_PATH}`;

// The page loads only Google Fonts; the callback URL's code and state must never leave the machine.
const CALLBACK_PAGE_HEADERS = {
  "content-type": "text/html; charset=utf-8",
  "cache-control": "no-store",
  "referrer-policy": "no-referrer",
  "content-security-policy":
    "default-src 'none'; style-src 'unsafe-inline' https://fonts.googleapis.com; font-src https://fonts.gstatic.com",
  connection: "close",
} as const;

export type LoopbackListenerOptions = {
  timeoutMs: number;
};

export type LoopbackListener = {
  redirectUrl: string;
  state: string;
  callback: Promise<URLSearchParams>;
  close: () => void;
};

function matchesState(received: string | null, expected: string): boolean {
  if (received === null) return false;
  const left = Buffer.from(received);
  const right = Buffer.from(expected);
  return left.length === right.length && timingSafeEqual(left, right);
}

function listenOnFreePort(server: Server): Promise<number> {
  return new Promise((resolve, reject) => {
    server.once("error", (error: NodeJS.ErrnoException) => {
      reject(
        new Error(
          `cannot listen on ${LOOPBACK_ADDRESS} for the login callback (${error.code ?? error.message})`,
        ),
      );
    });
    server.listen(0, LOOPBACK_ADDRESS, () => {
      const address = server.address();
      if (address === null || typeof address === "string") {
        reject(new Error("the login callback listener has no port"));
        return;
      }
      resolve(address.port);
    });
  });
}

export async function startLoopbackListener(
  options: LoopbackListenerOptions,
): Promise<LoopbackListener> {
  const { timeoutMs } = options;
  const state = randomBytes(32).toString("base64url");
  const { promise: callback, resolve, reject } = Promise.withResolvers<URLSearchParams>();
  // A timeout may fire before anyone awaits the callback.
  void Promise.allSettled([callback]);

  function handle(request: IncomingMessage, response: ServerResponse): void {
    const url = new URL(request.url ?? "/", "http://localhost");
    if (url.pathname !== CALLBACK_PATH) {
      response.writeHead(404, { connection: "close" }).end();
      return;
    }
    if (!matchesState(url.searchParams.get("state"), state)) {
      response
        .writeHead(400, { "content-type": "text/plain; charset=utf-8", connection: "close" })
        .end("This callback does not belong to the pending valcloud login.\n");
      return;
    }
    response
      .writeHead(200, CALLBACK_PAGE_HEADERS)
      .end(renderCallbackPage(parseCallbackOutcome(url.searchParams)));
    resolve(url.searchParams);
  }

  const server = createServer(handle);
  const port = await listenOnFreePort(server);

  const timer = setTimeout(() => {
    reject(
      new CliFailureError(
        createFailure(
          "runtime",
          `login timed out after ${Math.round(timeoutMs / 60_000)} minutes`,
          "if the browser showed an error page instead of a sign-in page, the authorization server does not know valcloud's client ID",
        ),
      ),
    );
  }, timeoutMs);

  return {
    redirectUrl: `http://${LOOPBACK_ADDRESS}:${port}${CALLBACK_PATH}`,
    state,
    callback,
    close() {
      clearTimeout(timer);
      server.close();
      server.closeAllConnections();
    },
  };
}
