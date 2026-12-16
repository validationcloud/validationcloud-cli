import { execFileSync } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseArgs } from "node:util";
import packageJson from "../package.json" with { type: "json" };

const USAGE = `usage: pnpm run release [--dry-run]

Releases the head of main from a fresh clone: waits for its CI run to pass, then
tags it and publishes the GitHub release. The published release starts the
Release workflow, which publishes the same version to npm.

Needs git, pnpm and a gh login that may push to the repository. Set GH_TOKEN to
release under another account than gh's active one.

  --dry-run  print the version and notes of the next release; change nothing`;

const repository = packageJson.repository.url.replace(/^git\+/u, "").replace(/\.git$/u, "");

function run(command: string, args: string[], cwd: string, env = process.env): void {
  execFileSync(command, args, { cwd, env, stdio: "inherit" });
}

function read(command: string, args: string[], cwd: string): string {
  return execFileSync(command, args, {
    cwd,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "inherit"],
  }).trim();
}

// The working checkout may be behind, dirty or on another branch; a clone is exactly what GitHub has.
function cloneMain(directory: string): void {
  run(
    "git",
    [
      "clone",
      "--quiet",
      // semantic-release runs a bare `git tag <name> <commit>`, which fails for want of a message where the maintainer's own git config signs tags.
      "--config",
      "tag.gpgSign=false",
      repository,
      ".",
    ],
    directory,
  );
}

// Pull requests are checked before the squash, so only the push run on main has tested the commit that gets tagged.
function awaitPassingCi(clone: string): void {
  const commit = read("git", ["rev-parse", "HEAD"], clone);
  const runId = read(
    "gh",
    [
      "run",
      "list",
      "--workflow",
      "ci.yml",
      "--event",
      "push",
      "--commit",
      commit,
      "--limit",
      "1",
      "--json",
      "databaseId",
      "--jq",
      ".[].databaseId",
    ],
    clone,
  );
  if (runId === "") {
    throw new Error(`CI has not started for ${commit}, the head of main; try again in a moment`);
  }
  try {
    run("gh", ["run", "watch", runId, "--exit-status"], clone);
  } catch (error) {
    throw new Error(`CI did not pass for ${commit}, the head of main, so it is not released`, {
      cause: error,
    });
  }
}

function tagAtHead(clone: string): string {
  return read("git", ["tag", "--points-at", "HEAD"], clone);
}

async function main(): Promise<void> {
  const { values } = parseArgs({
    options: {
      "dry-run": { type: "boolean", default: false },
      help: { type: "boolean", short: "h", default: false },
    },
    strict: true,
  });
  if (values.help) {
    console.log(USAGE);
    return;
  }

  const clone = await mkdtemp(join(tmpdir(), "valcloud-release-"));
  try {
    cloneMain(clone);
    const token = read("gh", ["auth", "token"], clone);
    awaitPassingCi(clone);
    // --ignore-scripts keeps dependency lifecycle scripts from running on the maintainer's machine.
    run("pnpm", ["install", "--frozen-lockfile", "--ignore-scripts"], clone);

    const tagBefore = tagAtHead(clone);
    run(
      "pnpm",
      [
        "exec",
        "semantic-release",
        // Outside a CI service semantic-release otherwise only ever does a dry run.
        "--no-ci",
        ...(values["dry-run"] ? ["--dry-run"] : []),
      ],
      clone,
      {
        ...process.env,
        GH_TOKEN: token,
        // The release writes the version into package.json, after which pnpm 11 would re-run the install, with lifecycle scripts, before the next `pnpm run`.
        pnpm_config_verify_deps_before_run: "false",
      },
    );
    const tag = tagAtHead(clone);
    if (tag !== tagBefore) {
      console.error(
        `${tag} is on GitHub. The Release workflow now publishes it to npm and smoke-tests the installer:`,
        `${repository}/actions/workflows/release.yml`,
      );
    }
  } finally {
    await rm(clone, { recursive: true, force: true });
  }
}

try {
  await main();
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
}
