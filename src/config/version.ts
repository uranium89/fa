import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { VERSION } from "@earendil-works/pi-coding-agent";

const __configDir = dirname(fileURLToPath(import.meta.url));

/** Read the fa package version from package.json, falling back to Pi's VERSION if unavailable. */
export function readFaVersion(fallback = VERSION): string {
  try {
    const pkgPath = resolve(__configDir, "..", "..", "package.json");
    const parsed = JSON.parse(readFileSync(pkgPath, "utf8")) as { version?: unknown };
    if (typeof parsed.version === "string" && parsed.version.trim().length > 0) {
      return parsed.version.trim();
    }
  } catch {
    // Fallback when package.json cannot be read
  }
  return fallback;
}
