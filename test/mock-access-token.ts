function base64url(value: unknown): string {
  return Buffer.from(JSON.stringify(value)).toString("base64url");
}

// Unsigned, but a JWT in shape, because the CLI reads the expiry from the payload.
export function mockAccessToken(sequence: number): string {
  const payload = { sub: "user-1", exp: Math.floor(Date.now() / 1000) + 3600, n: sequence };
  return `${base64url({ alg: "none" })}.${base64url(payload)}.sig`;
}
