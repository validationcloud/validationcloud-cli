import * as z from "zod";

export const GithubReleases = z.array(z.object({ tagName: z.string(), isDraft: z.boolean() }));
export type GithubReleases = z.infer<typeof GithubReleases>;

// Only a plain version is a release to semantic-release, and any other tag name could carry shell syntax into the removal command.
const VERSION_TAG = /^v\d+\.\d+\.\d+$/u;

export function newestVersionTag(tagRefsNewestFirst: string): string | undefined {
  return tagRefsNewestFirst
    .split("\n")
    .map((line) => line.replace(/^.*\trefs\/tags\//u, ""))
    .find((tag) => VERSION_TAG.test(tag));
}

// semantic-release pushes the tag before it publishes the GitHub release, and counts the next version from the newest tag whether its release went out or not. Left in place, a tag without one makes the next run skip that version.
export function removalOfUnpublished(
  tag: string,
  releases: GithubReleases,
  repositoryUrl: string,
): string | undefined {
  const repositorySlug = new URL(repositoryUrl).pathname.slice(1);
  const release = releases.find(({ tagName }) => tagName === tag);
  if (release === undefined) {
    return `gh api --method DELETE repos/${repositorySlug}/git/refs/tags/${tag}`;
  }
  if (release.isDraft) {
    return `gh release delete ${tag} --repo ${repositorySlug} --cleanup-tag --yes`;
  }
  return undefined;
}
