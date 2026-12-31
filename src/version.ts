import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

/** Reads the running app's version from its package.json (one level above src/ or dist/). */
export function readVersion(): string {
  const packageDir = dirname(fileURLToPath(import.meta.url));
  const { version } = JSON.parse(readFileSync(join(packageDir, "../package.json"), "utf8")) as {
    version: string;
  };
  return version;
}
