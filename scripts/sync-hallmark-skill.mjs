import { execFileSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(__dirname, "..");
const destDir = join(repoRoot, "skills", "hallmark");

const UPSTREAM_REPO = process.env.HALLMARK_REPO_URL || "https://github.com/nutlope/hallmark.git";
const EXCLUDED_SCRIPT_FILES = new Set(["install.mjs", "install-hook.mjs", "lint-hook.mjs"]);
const IGNORED_NAMES = new Set([".DS_Store", ".hallmark", ".git", "node_modules", "fixtures"]);

const localFallbacks = [
  process.env.HALLMARK_SKILL_DIR,
  join(homedir(), ".gemini", "config", "skills", "hallmark"),
  join(homedir(), ".agents", "skills", "hallmark"),
].filter((value) => typeof value === "string" && value.length > 0);

function hasValidSkill(dir) {
  return Boolean(dir) && existsSync(join(dir, "SKILL.md")) && existsSync(join(dir, "references")) && existsSync(join(dir, "scripts"));
}

function resolveSourceDir(useLocalOnly) {
  const explicit = process.env.HALLMARK_SKILL_DIR;
  if (explicit && hasValidSkill(explicit)) {
    return { dir: explicit, cleanup: undefined, origin: explicit };
  }

  if (!useLocalOnly) {
    const tempDir = mkdtempSync(join(tmpdir(), "fa-hallmark-sync-"));
    try {
      execFileSync("git", ["clone", "--depth", "1", UPSTREAM_REPO, tempDir], { stdio: "pipe" });
      const nestedSkillDir = join(tempDir, "skills", "hallmark");
      const clonedSkillDir = hasValidSkill(nestedSkillDir)
        ? nestedSkillDir
        : hasValidSkill(tempDir)
          ? tempDir
          : undefined;
      if (clonedSkillDir) {
        return {
          dir: clonedSkillDir,
          cleanup: () => rmSync(tempDir, { recursive: true, force: true }),
          origin: UPSTREAM_REPO,
        };
      }
      rmSync(tempDir, { recursive: true, force: true });
    } catch {
      rmSync(tempDir, { recursive: true, force: true });
    }
  }

  for (const candidate of localFallbacks) {
    if (hasValidSkill(candidate)) {
      return { dir: candidate, cleanup: undefined, origin: candidate };
    }
  }

  return undefined;
}

const useLocalOnly = process.argv.includes("--local");
const source = resolveSourceDir(useLocalOnly);

if (!source) {
  console.error(
    `Could not fetch Hallmark from ${UPSTREAM_REPO} or find a local copy.\nChecked:\n${localFallbacks.map((c) => `  - ${c}`).join("\n")}\nSet HALLMARK_SKILL_DIR to a valid Hallmark directory.`,
  );
  process.exit(1);
}

try {
  rmSync(destDir, { recursive: true, force: true });
  mkdirSync(destDir, { recursive: true });

  for (const file of ["SKILL.md", "LICENSE"]) {
    const srcFile = join(source.dir, file);
    if (existsSync(srcFile)) {
      cpSync(srcFile, join(destDir, file));
    }
  }

  cpSync(join(source.dir, "references"), join(destDir, "references"), {
    recursive: true,
    filter: (src) => !IGNORED_NAMES.has(basename(src)),
  });

  cpSync(join(source.dir, "scripts"), join(destDir, "scripts"), {
    recursive: true,
    filter: (src) => {
      const name = basename(src);
      if (IGNORED_NAMES.has(name)) return false;
      if (name.endsWith(".test.mjs")) return false;
      if (EXCLUDED_SCRIPT_FILES.has(name)) return false;
      return true;
    },
  });

  console.log(`Synced Hallmark runtime payload from ${source.origin} to ${destDir}`);
} finally {
  source.cleanup?.();
}
