import type {
  OAuthClientInformationContext,
  OAuthClientMetadata,
  OAuthClientProvider,
  OAuthDiscoveryState,
  StoredOAuthClientInformation,
  StoredOAuthTokens,
} from "@modelcontextprotocol/client";
import { AuthRequiredError } from "./auth-required-error.ts";
import { CLI_CLIENT_METADATA } from "./cli-oauth-client.ts";
import type { CredentialStore } from "./credential-store.ts";
import { REGISTERED_REDIRECT_URL } from "./loopback-listener.ts";
import { RefreshFailedError } from "./refresh-failed-error.ts";

export type RefreshOAuthProviderOptions = {
  store: CredentialStore;
  key: string;
};

function sameIssuer(left: string, right: string): boolean {
  return left.replace(/\/$/u, "") === right.replace(/\/$/u, "");
}

// Renews the stored session and never starts a new one: where the SDK would authorize or register, it throws.
export class RefreshOAuthProvider implements OAuthClientProvider {
  readonly #options: RefreshOAuthProviderOptions;
  #discoveryState: OAuthDiscoveryState | undefined;
  #handedOutRefreshToken: string | undefined;
  #tokensInvalidated = false;

  constructor(options: RefreshOAuthProviderOptions) {
    this.#options = options;
  }

  // Without a redirect URL the SDK requests tokens as a client that has no user.
  // oxlint-disable-next-line eslint/class-methods-use-this -- OAuthClientProvider is an instance interface
  get redirectUrl(): string {
    return REGISTERED_REDIRECT_URL;
  }

  // oxlint-disable-next-line eslint/class-methods-use-this -- OAuthClientProvider is an instance interface
  get clientMetadata(): OAuthClientMetadata {
    return CLI_CLIENT_METADATA;
  }

  // Tokens refresh only under the client they were issued to, which may predate the CLI's client ID metadata document.
  async clientInformation(
    context?: OAuthClientInformationContext,
  ): Promise<StoredOAuthClientInformation> {
    const entry = await this.#options.store.read(this.#options.key);
    const client = entry?.client;
    // The SDK registers a new client dynamically when this returns nothing or a client of another issuer.
    if (client === undefined) throw new AuthRequiredError();
    if (
      context !== undefined &&
      client.issuer !== undefined &&
      !sameIssuer(client.issuer, context.issuer)
    ) {
      throw new AuthRequiredError();
    }
    return client;
  }

  async saveClientInformation(client: StoredOAuthClientInformation): Promise<void> {
    const { store, key } = this.#options;
    await store.withLock(async () => {
      // The SDK may only stamp the issuer onto the client that login stored.
      const stored = await store.read(key);
      if (stored?.client?.client_id !== client.client_id) throw new AuthRequiredError();
      await store.update(key, (entry) => ({ ...entry, client }));
    });
  }

  async tokens(): Promise<StoredOAuthTokens | undefined> {
    const entry = await this.#options.store.read(this.#options.key);
    const tokens = entry?.tokens;
    this.#handedOutRefreshToken = tokens?.refresh_token;
    return tokens;
  }

  async saveTokens(tokens: StoredOAuthTokens): Promise<void> {
    this.#tokensInvalidated = false;
    await this.#options.store.update(this.#options.key, (entry) => ({
      ...entry,
      tokens:
        tokens.refresh_token === undefined && entry.tokens?.refresh_token !== undefined
          ? { ...tokens, refresh_token: entry.tokens.refresh_token }
          : tokens,
      tokensSavedAtMs: Date.now(),
    }));
  }

  redirectToAuthorization(): never {
    // The SDK falls back to a new authorization when a refresh fails for a non-OAuth reason (5xx, network).
    if (this.#handedOutRefreshToken !== undefined && !this.#tokensInvalidated) {
      throw new RefreshFailedError();
    }
    throw new AuthRequiredError();
  }

  // The SDK saves a verifier before every redirect, including the one this provider refuses.
  // oxlint-disable-next-line eslint/class-methods-use-this, eslint/no-empty-function -- OAuthClientProvider is an instance interface
  saveCodeVerifier(): void {}

  // oxlint-disable-next-line eslint/class-methods-use-this -- OAuthClientProvider is an instance interface
  codeVerifier(): never {
    throw new AuthRequiredError();
  }

  saveDiscoveryState(state: OAuthDiscoveryState): void {
    this.#discoveryState = state;
  }

  discoveryState(): OAuthDiscoveryState | undefined {
    return this.#discoveryState;
  }

  // Another process may have rotated the refresh token since this one read it; its newer tokens must survive.
  async #invalidateStoredTokens(removeEntry: boolean): Promise<void> {
    const { store, key } = this.#options;
    await store.withLock(async () => {
      const entry = await store.read(key);
      if (
        entry?.tokens !== undefined &&
        entry.tokens.refresh_token !== this.#handedOutRefreshToken
      ) {
        return;
      }
      this.#tokensInvalidated = true;
      if (removeEntry) {
        await store.remove(key);
        return;
      }
      await store.update(key, ({ tokens: _tokens, tokensSavedAtMs: _savedAt, ...rest }) => rest);
    });
  }

  async invalidateCredentials(
    scope: "all" | "client" | "tokens" | "verifier" | "discovery",
  ): Promise<void> {
    if (scope === "discovery") {
      this.#discoveryState = undefined;
    } else if (scope === "client") {
      await this.#options.store.update(this.#options.key, ({ client: _client, ...rest }) => rest);
    } else if (scope !== "verifier") {
      await this.#invalidateStoredTokens(scope === "all");
    }
  }
}
