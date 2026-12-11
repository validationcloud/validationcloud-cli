import type { OAuthClientMetadata } from "@modelcontextprotocol/client";
import { REGISTERED_REDIRECT_URL } from "./loopback-listener.ts";

export const DEFAULT_SCOPES = ["openid", "profile", "email"];

// Served by the production gateway; each authorization server holds its own imported copy of this one document.
export const CLI_CLIENT_ID = "https://mcp.validationcloud.io/oauth/cli/client.json";

// The SDK chooses scopes from these; what the authorization server knows about the client is the document at CLI_CLIENT_ID.
export const CLI_CLIENT_METADATA: OAuthClientMetadata = {
  redirect_uris: [REGISTERED_REDIRECT_URL],
  grant_types: ["authorization_code", "refresh_token"],
  scope: [...DEFAULT_SCOPES, "offline_access"].join(" "),
};
