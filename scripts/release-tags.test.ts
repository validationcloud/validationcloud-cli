import { describe, expect, it } from "vitest";
import { newestVersionTag, removalOfUnpublished } from "./release-tags.ts";

describe("newestVersionTag", () => {
  it("names the first tag of a newest-first listing", () => {
    const tagRefs = [
      "17835a94ad28146f5832d42e0410880aacd013af\trefs/tags/v0.10.0",
      "cafeaaaa4492d044be04831b1768a9795a81d714\trefs/tags/v0.9.0",
    ].join("\n");

    expect(newestVersionTag(tagRefs)).toBe("v0.10.0");
  });

  it("passes over a tag that is not a plain version", () => {
    const tagRefs = [
      "5a2c41c3f233c2c5301fd4b6c29712abe7aa2a8e\trefs/tags/v999.0.0$(id)",
      "cafeaaaa4492d044be04831b1768a9795a81d714\trefs/tags/v0.9.0",
    ].join("\n");

    expect(newestVersionTag(tagRefs)).toBe("v0.9.0");
  });

  it("finds none in a repository without tags", () => {
    expect(newestVersionTag("")).toBeUndefined();
  });
});

describe("removalOfUnpublished", () => {
  const repositoryUrl = "https://github.com/validationcloud/validationcloud-cli";

  it("leaves a tag whose release is published", () => {
    expect(
      removalOfUnpublished("v0.5.0", [{ tagName: "v0.5.0", isDraft: false }], repositoryUrl),
    ).toBeUndefined();
  });

  it("deletes a tag that has no release", () => {
    expect(
      removalOfUnpublished("v0.5.0", [{ tagName: "v0.4.0", isDraft: false }], repositoryUrl),
    ).toBe("gh api --method DELETE repos/validationcloud/validationcloud-cli/git/refs/tags/v0.5.0");
  });

  it("deletes a draft release together with its tag", () => {
    expect(
      removalOfUnpublished("v0.5.0", [{ tagName: "v0.5.0", isDraft: true }], repositoryUrl),
    ).toBe(
      "gh release delete v0.5.0 --repo validationcloud/validationcloud-cli --cleanup-tag --yes",
    );
  });
});
