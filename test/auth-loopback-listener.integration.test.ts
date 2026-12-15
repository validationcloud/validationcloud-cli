import { afterEach, describe, expect, it } from "vitest";
import { startLoopbackListener } from "#auth/loopback-listener";
import type { LoopbackListener } from "#auth/loopback-listener";

const listeners: LoopbackListener[] = [];

async function start(): Promise<LoopbackListener> {
  const listener = await startLoopbackListener({ timeoutMs: 60_000 });
  listeners.push(listener);
  return listener;
}

async function get(url: string): Promise<{ status: number; body: string }> {
  const response = await fetch(url);
  return { status: response.status, body: await response.text() };
}

async function getResponse(url: string): Promise<{ response: Response; body: string }> {
  const response = await fetch(url);
  return { response, body: await response.text() };
}

afterEach(() => {
  for (const listener of listeners.splice(0)) listener.close();
});

describe("login loopback listener", () => {
  it("answers a forged state with 400 without echoing it and keeps waiting", async () => {
    const { redirectUrl, state, callback } = await start();

    await expect(get(`${redirectUrl}?code=evil&state=%3Cscript%3Eforged`)).resolves.toStrictEqual({
      status: 400,
      body: "This callback does not belong to the pending valcloud login.\n",
    });
    await expect(get(`${redirectUrl}?code=evil`)).resolves.toStrictEqual({
      status: 400,
      body: "This callback does not belong to the pending valcloud login.\n",
    });

    const { status, body } = await get(`${redirectUrl}?code=good&state=${state}`);

    expect(status).toBe(200);
    expect(body).toContain("<h1>You're logged in to Validation Cloud</h1>");

    const params = await callback;

    expect(params.get("code")).toBe("good");
  });

  it("serves the page with headers that keep the callback URL from leaking", async () => {
    const { redirectUrl, state, callback } = await start();
    const { response } = await getResponse(`${redirectUrl}?code=good&state=${state}`);
    await callback;

    expect(response.headers.get("content-type")).toBe("text/html; charset=utf-8");
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(response.headers.get("referrer-policy")).toBe("no-referrer");
    expect(response.headers.get("content-security-policy")).toBe(
      "default-src 'none'; style-src 'unsafe-inline' https://fonts.googleapis.com; font-src https://fonts.gstatic.com",
    );
  });

  it("resolves on an error callback that carries the expected state", async () => {
    const { redirectUrl, state, callback } = await start();
    const { body } = await get(
      `${redirectUrl}?error=access_denied&error_description=%3Cb%3Eno%3C%2Fb%3E&state=${state}`,
    );
    const params = await callback;

    expect(params.get("error")).toBe("access_denied");
    expect(body).toContain("<h1>Login was not completed</h1>");
    expect(body).toContain("<code>access_denied</code>");
    expect(body).toContain('<p class="detail">&lt;b&gt;no&lt;/b&gt;</p>');
  });

  it("ignores an error callback with a forged state", async () => {
    const { redirectUrl, state, callback } = await start();

    await expect(get(`${redirectUrl}?error=access_denied&state=forged`)).resolves.toStrictEqual({
      status: 400,
      body: "This callback does not belong to the pending valcloud login.\n",
    });

    await get(`${redirectUrl}?code=good&state=${state}`);
    const params = await callback;

    expect(params.get("code")).toBe("good");
  });

  it("reports a callback address on a port of its own, so two logins can wait at once", async () => {
    const first = await start();
    const second = await start();

    expect(first.redirectUrl).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/callback$/u);

    await get(`${second.redirectUrl}?code=second&state=${second.state}`);
    await get(`${first.redirectUrl}?code=first&state=${first.state}`);
    const codes = await Promise.all([first.callback, second.callback]);

    expect(codes.map((params) => params.get("code"))).toStrictEqual(["first", "second"]);
  });

  it("refuses a callback that carries another login's state", async () => {
    const first = await start();
    const second = await start();

    await expect(
      get(`${first.redirectUrl}?code=stolen&state=${second.state}`),
    ).resolves.toStrictEqual({
      status: 400,
      body: "This callback does not belong to the pending valcloud login.\n",
    });
  });
});
