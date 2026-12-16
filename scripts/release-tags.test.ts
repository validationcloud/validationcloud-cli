import { describe, expect, it } from "vitest";
import { tagsAtCommit, unpublishedTag } from "./release-tags.ts";

const lsRemoteTags = [
  "cafeaaaa4492d044be04831b1768a9795a81d714\trefs/tags/v0.4.0",
  "17835a94ad28146f5832d42e0410880aacd013af\trefs/tags/v0.5.0",
].join("\n");

describe("tagsAtCommit", () => {
  it("names the tags that point at the commit", () => {
    expect(tagsAtCommit(lsRemoteTags, "17835a94ad28146f5832d42e0410880aacd013af")).toStrictEqual([
      "v0.5.0",
    ]);
  });

  it("finds none for a commit without a tag", () => {
    expect(tagsAtCommit(lsRemoteTags, "0ad480f0000000000000000000000000000000000")).toStrictEqual(
      [],
    );
  });

  it("finds none when the repository has no tags", () => {
    expect(tagsAtCommit("", "17835a94ad28146f5832d42e0410880aacd013af")).toStrictEqual([]);
  });
});

describe("unpublishedTag", () => {
  it("accepts a tag whose release is published", () => {
    expect(unpublishedTag(["v0.5.0"], [{ tagName: "v0.5.0", isDraft: false }])).toBeUndefined();
  });

  it("removes a tag without a release by deleting the tag", () => {
    expect(unpublishedTag(["v0.5.0"], [{ tagName: "v0.4.0", isDraft: false }])).toStrictEqual({
      tag: "v0.5.0",
      removal: "git push origin :refs/tags/v0.5.0",
    });
  });

  it("removes a tag with a draft release by deleting the draft and the tag", () => {
    expect(unpublishedTag(["v0.5.0"], [{ tagName: "v0.5.0", isDraft: true }])).toStrictEqual({
      tag: "v0.5.0",
      removal: "gh release delete v0.5.0 --cleanup-tag --yes",
    });
  });
});
