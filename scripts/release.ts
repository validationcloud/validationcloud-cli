import { execFileSync } from "node:child_process";
import { appendFile } from "node:fs/promises";
import semanticRelease from "semantic-release";
import * as z from "zod";
import { GithubReleases, newestVersionTag, removalOfUnpublished } from "./release-tags.ts";

const Environment = z.object({
  GITHUB_REPOSITORY: z.literal("validationcloud/validationcloud-cli"),
  GITHUB_REF: z.literal("refs/heads/main"),
  GITHUB_SHA: z.string().regex(/^[a-f0-9]{40}$/u),
  GITHUB_OUTPUT: z.string().min(1),
  GITHUB_TOKEN: z.string().min(1),
  DRY_RUN: z.enum(["true", "false"]),
});

const PushRuns = z.object({
  workflow_runs: z.array(z.object({ conclusion: z.string().nullable() })),
});

const environment = Environment.safeParse(process.env);
if (!environment.success || process.argv.length !== 2) {
  throw new Error("Run the Release workflow on main in GitHub Actions.");
}
const {
  GITHUB_REPOSITORY,
  GITHUB_TOKEN,
  GITHUB_SHA: sha,
  GITHUB_OUTPUT,
  DRY_RUN,
} = environment.data;

async function github(path: string): Promise<unknown> {
  const response = await fetch(`https://api.github.com/repos/${GITHUB_REPOSITORY}/${path}`, {
    headers: { Authorization: `Bearer ${GITHUB_TOKEN}` },
  });
  if (!response.ok) throw new Error(`GET ${path} returned ${response.status}`);
  return response.json();
}

function git(...args: string[]): string {
  return execFileSync("git", args, { encoding: "utf8" }).trim();
}

function newestRemoteTag(): string | undefined {
  return newestVersionTag(
    git("ls-remote", "--tags", "--refs", "--sort=-v:refname", "origin", "v*"),
  );
}

async function requirePublished(tag: string | undefined): Promise<void> {
  if (tag === undefined) return;
  const releases = GithubReleases.parse(await github("releases?per_page=100"));
  const removal = removalOfUnpublished(tag, releases, `https://github.com/${GITHUB_REPOSITORY}`);
  if (removal !== undefined) {
    throw new Error(
      `${tag} is tagged on GitHub but its release was never published. Remove it with \`${removal}\`, then run this again.`,
    );
  }
}

async function main(): Promise<void> {
  const dryRun = DRY_RUN === "true";
  const runs = PushRuns.parse(
    await github(`actions/workflows/ci.yml/runs?branch=main&event=push&head_sha=${sha}&per_page=1`),
  );
  if (runs.workflow_runs[0]?.conclusion !== "success") {
    throw new Error(`Wait for push CI to pass for ${sha} on main before releasing.`);
  }

  await requirePublished(newestRemoteTag());
  if (
    git("rev-parse", "HEAD") !== sha ||
    git("ls-remote", "origin", "refs/heads/main") !== `${sha}\trefs/heads/main`
  ) {
    throw new Error(`${sha} is not the checked-out head of main. Start a new Release run.`);
  }

  const result = await semanticRelease({ dryRun }).catch(async () => {
    await requirePublished(newestRemoteTag());
    throw new Error("semantic-release failed; see its output above.");
  });
  if (dryRun) {
    console.error("Preview only. No tag or release was published.");
    return;
  }
  if (result === false) return;
  const ref = `refs/tags/${result.nextRelease.gitTag}`;
  if (git("ls-remote", "origin", ref) !== `${sha}\t${ref}`) {
    throw new Error(`${ref} does not point to the released commit ${sha}.`);
  }
  await requirePublished(result.nextRelease.gitTag);
  await appendFile(GITHUB_OUTPUT, `version=${result.nextRelease.version}\n`);
}

try {
  await main();
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
}
