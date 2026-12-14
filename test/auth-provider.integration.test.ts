import { auth } from "@modelcontextprotocol/client";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { AuthRequiredError } from "#auth/auth-required-error";
import { withSdkConsoleCaptured } from "#auth/capture-sdk-console";
import { createCredentialStore } from "#auth/credential-store";
import type { CredentialEntry, CredentialStore } from "#auth/credential-store";
import { RefreshFailedError } from "#auth/refresh-failed-error";
import { RefreshOAuthProvider } from "#auth/refresh-oauth-provider";
import { LoginOAuthProvider } from "#auth/login-oauth-provider";
import { startMockAuthorizationServer } from "./auth-mock-authorization-server.ts";
import type { MockAuthorizationServer } from "./auth-mock-authorization-server.ts";

// Payload {"exp":1}: expired long ago.
const EXPIRED_ACCESS_TOKEN = "h.eyJleHAiOjF9.s";

let directory: string;
let store: CredentialStore;
let server: MockAuthorizationServer;
let key: string;

function storedProvider(): RefreshOAuthProvider {
  return new RefreshOAuthProvider({ store, key });
}

async function seed(client: CredentialEntry["client"]): Promise<void> {
  await store.update(key, () => ({
    client,
    tokens: {
      access_token: EXPIRED_ACCESS_TOKEN,
      token_type: "Bearer",
      refresh_token: "rt-seed",
      issuer: server.issuer,
    },
    tokensSavedAtMs: 0,
  }));
}

function loginProvider(redirects: URL[]): LoginOAuthProvider {
  return new LoginOAuthProvider({
    store,
    key,
    redirectUrl: "http://127.0.0.1:49152/callback",
    state: "state-1",
    onRedirect: (authorizationUrl) => {
      redirects.push(authorizationUrl);
      return Promise.resolve();
    },
  });
}

function runAuth(
  provider: LoginOAuthProvider | RefreshOAuthProvider,
  authorizationCode?: string,
): ReturnType<typeof withSdkConsoleCaptured> {
  return withSdkConsoleCaptured(() =>
    auth(provider, { serverUrl: new URL(server.mcpUrl), authorizationCode }),
  );
}

beforeEach(async () => {
  directory = await mkdtemp(join(tmpdir(), "vc-auth-provider-"));
  store = createCredentialStore(join(directory, "credentials.json"));
  server = await startMockAuthorizationServer({ refreshDelayMs: 0, reuseDelayMs: 0 });
  key = server.mcpUrl;
});

afterEach(async () => {
  await server.close();
  await rm(directory, { recursive: true, force: true });
});

describe("the OAuth provider outside login", () => {
  it("refreshes expired tokens with the stored client", async () => {
    server.acceptRefreshToken("rt-seed");
    await seed({ client_id: "cli-client", issuer: server.issuer });
    const run = await runAuth(storedProvider());

    expect(run).toStrictEqual({ status: "fulfilled", value: "AUTHORIZED", suppressedCount: 0 });
    expect(server.registrations).toStrictEqual([]);

    const entry = await store.read(key);

    expect(entry?.tokens?.refresh_token).toBe("rt-1");
    expect(entry?.client).toStrictEqual({ client_id: "cli-client", issuer: server.issuer });
  });

  it("stamps the issuer onto a stored client without registering a new one", async () => {
    server.acceptRefreshToken("rt-seed");
    await seed({ client_id: "cli-client" });
    const run = await runAuth(storedProvider());

    expect(run).toStrictEqual({ status: "fulfilled", value: "AUTHORIZED", suppressedCount: 1 });
    expect(server.registrations).toStrictEqual([]);

    const entry = await store.read(key);

    expect(entry?.client).toStrictEqual({ client_id: "cli-client", issuer: server.issuer });
    expect(entry?.tokens?.refresh_token).toBe("rt-1");
  });

  it("requires login instead of registering when no client is stored", async () => {
    server.acceptRefreshToken("rt-seed");
    await seed(undefined);
    const run = await runAuth(storedProvider());

    expect(run).toStrictEqual({
      status: "rejected",
      reason: expect.any(AuthRequiredError) as unknown,
      suppressedCount: 0,
    });
    expect(server.registrations).toStrictEqual([]);
    expect(server.tokenRequests).toStrictEqual([]);
  });

  it("requires login instead of registering when the stored client belongs to another issuer", async () => {
    server.acceptRefreshToken("rt-seed");
    await seed({ client_id: "cli-client", issuer: "https://other-issuer.example.com" });
    const run = await runAuth(storedProvider());

    expect(run).toStrictEqual({
      status: "rejected",
      reason: expect.any(AuthRequiredError) as unknown,
      suppressedCount: 0,
    });
    expect(server.registrations).toStrictEqual([]);
    expect(server.tokenRequests).toStrictEqual([]);
  });

  it("refuses to save a different client", async () => {
    await seed({ client_id: "cli-client", issuer: server.issuer });

    await expect(
      storedProvider().saveClientInformation({ client_id: "registered-1" }),
    ).rejects.toThrow(AuthRequiredError);

    const entry = await store.read(key);

    expect(entry?.client).toStrictEqual({ client_id: "cli-client", issuer: server.issuer });
  });

  it("keeps the stored credentials when the token endpoint fails with 500", async () => {
    server.acceptRefreshToken("rt-seed");
    server.failTokenRequests(500);
    await seed({ client_id: "cli-client", issuer: server.issuer });
    const run = await runAuth(storedProvider());

    expect(run).toStrictEqual({
      status: "rejected",
      reason: expect.any(RefreshFailedError) as unknown,
      suppressedCount: 1,
    });

    const entry = await store.read(key);

    expect(entry?.tokens?.refresh_token).toBe("rt-seed");
  });

  it("deletes tokens the authorization server refuses with invalid_grant and requires login", async () => {
    await seed({ client_id: "cli-client", issuer: server.issuer });
    const provider = storedProvider();
    const run = await runAuth(provider);

    expect(run).toStrictEqual({
      status: "rejected",
      reason: expect.any(AuthRequiredError) as unknown,
      suppressedCount: 1,
    });
    await expect(store.read(key)).resolves.toStrictEqual({
      client: { client_id: "cli-client", issuer: server.issuer },
    });
  });

  it("keeps tokens another process rotated in after this one read them", async () => {
    await seed({ client_id: "cli-client", issuer: server.issuer });
    const provider = storedProvider();
    await provider.tokens();
    await store.update(key, (entry) => ({
      ...entry,
      tokens: { access_token: "newer", token_type: "Bearer", refresh_token: "rt-newer" },
    }));
    await provider.invalidateCredentials("tokens");

    const entry = await store.read(key);

    expect(entry?.tokens?.refresh_token).toBe("rt-newer");
  });
});

describe("the OAuth provider during login", () => {
  it("signs in as the client ID metadata document and stores it with the tokens", async () => {
    server.acceptAuthorizationCode("code-1");
    const redirects: URL[] = [];
    const provider = loginProvider(redirects);
    const redirected = await runAuth(provider);
    const authorized = await runAuth(provider, "code-1");

    expect([redirected, authorized]).toStrictEqual([
      { status: "fulfilled", value: "REDIRECT", suppressedCount: 0 },
      { status: "fulfilled", value: "AUTHORIZED", suppressedCount: 0 },
    ]);
    expect(redirects.map((url) => Object.fromEntries(url.searchParams))).toMatchObject([
      {
        client_id: "https://mcp.validationcloud.io/oauth/cli/client.json",
        redirect_uri: "http://127.0.0.1:49152/callback",
        state: "state-1",
      },
    ]);
    expect(server.registrations).toStrictEqual([]);

    const entry = await store.read(key);

    expect(entry?.client).toStrictEqual({
      client_id: "https://mcp.validationcloud.io/oauth/cli/client.json",
      issuer: server.issuer,
    });
    expect(entry?.tokens?.refresh_token).toBe("rt-1");
  });

  it("asks for a refresh token without forcing the consent page again", async () => {
    const redirects: URL[] = [];
    await runAuth(loginProvider(redirects));

    expect(
      redirects.map((url) => [url.searchParams.get("scope"), url.searchParams.get("prompt")]),
    ).toStrictEqual([["openid profile email offline_access", null]]);
  });

  it("stores a session that refreshes without registering", async () => {
    server.acceptAuthorizationCode("code-1");
    const provider = loginProvider([]);
    await runAuth(provider);
    await runAuth(provider, "code-1");
    const refreshed = await runAuth(storedProvider());

    expect(refreshed).toStrictEqual({
      status: "fulfilled",
      value: "AUTHORIZED",
      suppressedCount: 0,
    });
    expect(server.registrations).toStrictEqual([]);

    const entry = await store.read(key);

    expect(entry?.tokens?.refresh_token).toBe("rt-2");
  });

  it("ignores the client an earlier version registered and leaves its session until the code is exchanged", async () => {
    await seed({ client_id: "registered-1", issuer: server.issuer });
    const redirects: URL[] = [];
    await runAuth(loginProvider(redirects));

    expect(redirects.map((url) => url.searchParams.get("client_id"))).toStrictEqual([
      "https://mcp.validationcloud.io/oauth/cli/client.json",
    ]);
    await expect(store.read(key)).resolves.toStrictEqual({
      client: { client_id: "registered-1", issuer: server.issuer },
      tokens: {
        access_token: EXPIRED_ACCESS_TOKEN,
        token_type: "Bearer",
        refresh_token: "rt-seed",
        issuer: server.issuer,
      },
      tokensSavedAtMs: 0,
    });
  });

  it("leaves the earlier session when the code exchange fails", async () => {
    await seed({ client_id: "registered-1", issuer: server.issuer });
    const provider = loginProvider([]);
    await runAuth(provider);
    const exchanged = await runAuth(provider, "code-1");

    expect(exchanged).toStrictEqual({
      status: "rejected",
      reason: expect.objectContaining({ code: "invalid_grant" }) as unknown,
      suppressedCount: 1,
    });
    await expect(store.read(key)).resolves.toStrictEqual({
      client: { client_id: "registered-1", issuer: server.issuer },
      tokens: {
        access_token: EXPIRED_ACCESS_TOKEN,
        token_type: "Bearer",
        refresh_token: "rt-seed",
        issuer: server.issuer,
      },
      tokensSavedAtMs: 0,
    });
  });

  it("fails before redirecting or registering when the server does not accept client ID metadata documents", async () => {
    server.stopAdvertisingClientIdMetadataDocuments();
    const redirects: URL[] = [];
    const run = await runAuth(loginProvider(redirects));

    expect(run).toStrictEqual({
      status: "rejected",
      reason: expect.objectContaining({
        message: expect.stringContaining("does not accept Client ID Metadata Documents") as unknown,
      }) as unknown,
      suppressedCount: 0,
    });
    expect(redirects).toStrictEqual([]);
    expect(server.registrations).toStrictEqual([]);
  });
});
