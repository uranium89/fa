import { cpSync, existsSync, mkdirSync, rmSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(__dirname, "..");
const targetDir = join(repoRoot, "skills");

const candidateSources = [
  process.env.ASTACK_SKILLS_DIR,
  join(homedir(), ".gemini", "config", "plugins", "astack", "skills"),
  join(homedir(), ".agents", "skills"),
].filter((value) => typeof value === "string" && value.length > 0);

const requiredSkills = [
  "astack",
  "codebase-truth",
  "design-patterns",
  "test-confidence",
  "test-types",
];

function findSourceDir() {
  for (const candidate of candidateSources) {
    if (requiredSkills.every((skill) => existsSync(join(candidate, skill, "SKILL.md")))) {
      return candidate;
    }
  }
  return undefined;
}

const sourceDir = findSourceDir();
if (!sourceDir) {
  console.error(
    `Could not find astack skills directory. Checked:\n${candidateSources.map((c) => `  - ${c}`).join("\n")}\nSet ASTACK_SKILLS_DIR to the astack skills path.`,
  );
  process.exit(1);
}

mkdirSync(targetDir, { recursive: true });

for (const skill of requiredSkills) {
  const destSkillDir = join(targetDir, skill);
  rmSync(destSkillDir, { recursive: true, force: true });
  cpSync(join(sourceDir, skill), destSkillDir, { recursive: true });
}

console.log(`Synced ${requiredSkills.length} astack skills from ${sourceDir} to ${targetDir}`);
