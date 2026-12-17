import { analyzeCommits } from "@semantic-release/commit-analyzer";
import { describe, expect, it } from "vitest";
import config from "../release.config.js";
import { RELEASE_ASSETS } from "./build-release.ts";

type PluginSpec = string | [string, Record<string, unknown>];
const plugins = config.plugins as PluginSpec[];

function optionsOf(name: string): Record<string, unknown> {
  const spec = plugins.find((plugin) => Array.isArray(plugin) && plugin[0] === name);
  if (!Array.isArray(spec)) throw new TypeError(`${name} is not configured`);
  return spec[1];
}

// The analyzer is listed by name only, so it runs with its default rules.
function commitAnalyzerOptions(): Record<string, unknown> {
  if (!plugins.includes("@semantic-release/commit-analyzer")) {
    throw new Error("the commit analyzer is not configured with its default options");
  }
  return {};
}

function pluginNames(): string[] {
  return plugins.map((plugin) => (typeof plugin === "string" ? plugin : plugin[0]));
}

async function releaseFor(message: string): Promise<string | null> {
  return analyzeCommits(commitAnalyzerOptions(), {
    cwd: process.cwd(),
    commits: [{ hash: "abc", message }],
    logger: { log: () => undefined },
  });
}

describe("release config", () => {
  it("builds the bundle after npm has written the version into package.json", () => {
    expect(pluginNames()).toStrictEqual([
      "@semantic-release/commit-analyzer",
      "@semantic-release/release-notes-generator",
      "@semantic-release/npm",
      "@semantic-release/exec",
      "@semantic-release/github",
    ]);
  });

  it("leaves the npm publish to release.yml, the package's trusted publisher", () => {
    expect(optionsOf("@semantic-release/npm")).toStrictEqual({ npmPublish: false });
  });

  it("uploads exactly the files build-release.ts checks for", () => {
    expect(optionsOf("@semantic-release/github").assets).toStrictEqual(
      RELEASE_ASSETS.map((asset) => ({ path: `release/${asset}` })),
    );
  });

  it.each([
    ["fix(runtime): bundle Node.js 24.23.0", "patch"],
    ["fix(deps): bump zod", "patch"],
    ["feat(runtime): add a platform", "minor"],
    ["feat: add a command", "minor"],
    ["chore(deps): bump zod", null],
    ["chore(runtime): bundle Node.js 24.23.0", null],
    ["fix(runtime): drop Node.js 22\n\nBREAKING CHANGE: Node.js 22 is no longer bundled", "major"],
  ])("%s releases %s", async (message, release) => {
    await expect(releaseFor(message)).resolves.toBe(release);
  });
});
