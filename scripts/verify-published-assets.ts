import { readFile } from "node:fs/promises";
import { join } from "node:path";
import packageJson from "../package.json" with { type: "json" };
import { RELEASE_ASSETS, releaseDirectory } from "./build-release.ts";
import { releaseAssetUrl } from "./render-installer.ts";

async function download(url: string): Promise<Buffer> {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`GET ${url} returned ${response.status}`);
  return Buffer.from(await response.arrayBuffer());
}

async function main(): Promise<void> {
  const { version } = packageJson;
  for (const asset of RELEASE_ASSETS) {
    const built = await readFile(join(releaseDirectory, asset));
    const published = await download(releaseAssetUrl(version, asset));
    if (!built.equals(published)) {
      throw new Error(
        `${asset} in the v${version} GitHub release differs from the one built from this checkout`,
      );
    }
  }
  console.error(`The v${version} GitHub release carries the assets this checkout builds.`);
}

try {
  await main();
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
}
