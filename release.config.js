// The plugin list spells out semantic-release's defaults (with the exec step added) because the order matters: @semantic-release/npm writes the release version into package.json before the exec step bundles it into valcloud.mjs. The commit analyzer keeps its default rules on purpose: any custom releaseRules replace the default breaking-change rule, so a fix(runtime) commit with a BREAKING CHANGE footer would release a patch.
const config = {
  plugins: [
    "@semantic-release/commit-analyzer",
    "@semantic-release/release-notes-generator",
    // Only writes the version into package.json. release.yml publishes to npm, because npm's trusted publishing accepts a package only from the workflow it names, on a GitHub-hosted runner.
    ["@semantic-release/npm", { npmPublish: false }],
    [
      "@semantic-release/exec",
      { prepareCmd: "node scripts/build-release.ts ${nextRelease.version}" },
    ],
    [
      "@semantic-release/github",
      {
        assets: [
          { path: "release/valcloud.mjs" },
          { path: "release/install.sh" },
          { path: "release/SHA256SUMS" },
        ],
        // A failed release already shows in the maintainer's terminal; the default would also open an issue under their account.
        failComment: false,
      },
    ],
  ],
};

export default config;
