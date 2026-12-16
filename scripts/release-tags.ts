import * as z from "zod";

export const GithubReleases = z.array(z.object({ tagName: z.string(), isDraft: z.boolean() }));
export type GithubReleases = z.infer<typeof GithubReleases>;

export function newestTag(tagRefsNewestFirst: string): string | undefined {
  const [newest = ""] = tagRefsNewestFirst.split("\n");
  return newest === "" ? undefined : newest.replace(/^.*\trefs\/tags\//u, "");
}

// semantic-release pushes the tag before it publishes the GitHub release, and counts the next version from the newest tag whether its release went out or not. Left in place, a tag without one makes the next run skip that version.
export function removalOfUnpublished(
  tag: string,
  releases: GithubReleases,
  repository: string,
): string | undefined {
  const release = releases.find(({ tagName }) => tagName === tag);
  if (release === undefined) return `git push ${repository} :refs/tags/${tag}`;
  if (release.isDraft) return `gh release delete ${tag} --repo ${repository} --cleanup-tag --yes`;
  return undefined;
}
