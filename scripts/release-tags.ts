import * as z from "zod";

export const GithubReleases = z.array(z.object({ tagName: z.string(), isDraft: z.boolean() }));
export type GithubReleases = z.infer<typeof GithubReleases>;

export function tagsAtCommit(lsRemoteTags: string, commit: string): string[] {
  return lsRemoteTags
    .split("\n")
    .filter((line) => line.startsWith(`${commit}\t`))
    .map((line) => line.replace(/^.*\trefs\/tags\//u, ""));
}

// semantic-release pushes the tag before it publishes the GitHub release, and a later run that finds the tag in place releases nothing and exits 0. Such a tag has to go before the commit can be released.
export function unpublishedTag(
  tags: string[],
  releases: GithubReleases,
): { tag: string; removal: string } | undefined {
  for (const tag of tags) {
    const release = releases.find(({ tagName }) => tagName === tag);
    if (release === undefined) return { tag, removal: `git push origin :refs/tags/${tag}` };
    if (release.isDraft) return { tag, removal: `gh release delete ${tag} --cleanup-tag --yes` };
  }
  return undefined;
}
