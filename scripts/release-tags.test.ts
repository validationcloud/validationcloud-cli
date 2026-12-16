import { describe, expect, it } from "vitest";
import { newestTag, removalOfUnpublished } from "./release-tags.ts";

describe("newestTag", () => {
  it("names the first tag of a newest-first listing", () => {
    const tagRefs = [
      "17835a94ad28146f5832d42e0410880aacd013af\trefs/tags/v0.10.0",
      "cafeaaaa4492d044be04831b1768a9795a81d714\trefs/tags/v0.9.0",
    ].join("\n");

    expect(newestTag(tagRefs)).toBe("v0.10.0");
  });

  it("finds none in a repository without tags", () => {
    expect(newestTag("")).toBeUndefined();
  });
});

describe("removalOfUnpublished", () => {
  const repository = "https://github.com/validationcloud/validationcloud-cli";

  it("leaves a tag whose release is published", () => {
    expect(
      removalOfUnpublished("v0.5.0", [{ tagName: "v0.5.0", isDraft: false }], repository),
    ).toBeUndefined();
  });

  it("deletes a tag that has no release", () => {
    expect(
      removalOfUnpublished("v0.5.0", [{ tagName: "v0.4.0", isDraft: false }], repository),
    ).toBe("git push https://github.com/validationcloud/validationcloud-cli :refs/tags/v0.5.0");
  });

  it("deletes a draft release together with its tag", () => {
    expect(removalOfUnpublished("v0.5.0", [{ tagName: "v0.5.0", isDraft: true }], repository)).toBe(
      "gh release delete v0.5.0 --repo https://github.com/validationcloud/validationcloud-cli --cleanup-tag --yes",
    );
  });
});
