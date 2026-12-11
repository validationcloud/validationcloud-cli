import { randomBytes } from "node:crypto";
import type {
  OAuthClientInformationContext,
  OAuthClientMetadata,
  OAuthClientProvider,
  OAuthDiscoveryState,
  StoredOAuthClientInformation,
  StoredOAuthTokens,
} from "@modelcontextprotocol/client";
import { CLI_CLIENT_ID, CLI_CLIENT_METADATA, DEFAULT_SCOPES } from "./cli-oauth-client.ts";
import type { CredentialStore } from "./credential-store.ts";
import { REDIRECT_URL } from "./loopback-listener.ts";
import { CliFailureError, createFailure } from "#core/cli-failure";

export type LoginOAuthProviderOptions = {
  store: CredentialStore;
  key: string;
  onRedirect: (authorizationUrl: URL) => Promise<void>;
};

// Holds a login in memory and writes the store once, so an unfinished login leaves the earlier session usable.
export class LoginOAuthProvider implements OAuthClientProvider {
  readonly #options: LoginOAuthProviderOptions;
  readonly #state = randomBytes(32).toString("base64url");
  #codeVerifier: string | undefined;
  #discoveryState: OAuthDiscoveryState | undefined;
  #client: StoredOAuthClientInformation | undefined;
  #tokens: StoredOAuthTokens | undefined;

  constructor(options: LoginOAuthProviderOptions) {
    this.#options = options;
  }

  // oxlint-disable-next-line eslint/class-methods-use-this -- OAuthClientProvider is an instance interface
  get redirectUrl(): string {
    return REDIRECT_URL;
  }

  // oxlint-disable-next-line eslint/class-methods-use-this -- OAuthClientProvider is an instance interface
  get clientMetadata(): OAuthClientMetadata {
    return CLI_CLIENT_METADATA;
  }

  // One value per provider, so the loopback listener can be told the state before the SDK builds the URL.
  state(): string {
    return this.#state;
  }

  clientInformation(context?: OAuthClientInformationContext): StoredOAuthClientInformation {
    if (context === undefined) {
      throw new Error("the SDK asked for a client without naming the issuer");
    }
    // Presenting the URL to a server that never fetches it ends on an error page in the browser, which the CLI cannot see.
    const metadata = this.#discoveryState?.authorizationServerMetadata;
    if (metadata?.client_id_metadata_document_supported !== true) {
      throw new CliFailureError(
        createFailure(
          "runtime",
          `the authorization server ${context.issuer} does not accept Client ID Metadata Documents`,
          "valcloud signs in only as its client document; if VC_MCP_URL is set, its gateway does not support that",
        ),
      );
    }
    this.#client = { client_id: CLI_CLIENT_ID, issuer: context.issuer };
    return this.#client;
  }

  tokens(): StoredOAuthTokens | undefined {
    return this.#tokens;
  }

  async saveTokens(tokens: StoredOAuthTokens): Promise<void> {
    const client = this.#client;
    if (client === undefined) throw new Error("login received tokens before choosing a client");
    this.#tokens = tokens;
    await this.#options.store.update(this.#options.key, () => ({
      client,
      tokens,
      tokensSavedAtMs: Date.now(),
    }));
  }

  async redirectToAuthorization(authorizationUrl: URL): Promise<void> {
    // The server's resource metadata omits offline_access, but the authorization server grants it.
    const requested = authorizationUrl.searchParams.get("scope")?.split(" ") ?? DEFAULT_SCOPES;
    const scopes = new Set([...requested, "offline_access"]);
    authorizationUrl.searchParams.set("scope", [...scopes].join(" "));
    await this.#options.onRedirect(authorizationUrl);
  }

  saveCodeVerifier(codeVerifier: string): void {
    this.#codeVerifier = codeVerifier;
  }

  codeVerifier(): string {
    if (this.#codeVerifier === undefined) throw new Error("no PKCE code verifier was saved");
    return this.#codeVerifier;
  }

  saveDiscoveryState(state: OAuthDiscoveryState): void {
    this.#discoveryState = state;
  }

  discoveryState(): OAuthDiscoveryState | undefined {
    return this.#discoveryState;
  }

  invalidateCredentials(scope: "all" | "client" | "tokens" | "verifier" | "discovery"): void {
    if (scope === "all" || scope === "tokens") this.#tokens = undefined;
    if (scope === "all" || scope === "verifier") this.#codeVerifier = undefined;
    if (scope === "all" || scope === "discovery") this.#discoveryState = undefined;
  }
}
