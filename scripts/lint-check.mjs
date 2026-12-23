import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(__dirname, "..");

const requiredSkills = [
  "astack",
  "codebase-truth",
  "debug",
  "design-patterns",
  "devsecops",
  "gitops",
  "grill-me",
  "hallmark",
  "refactor",
  "review",
  "test-confidence",
  "test-types",
];

const errors = [];

for (const skill of requiredSkills) {
  const skillPath = join(repoRoot, "skills", skill, "SKILL.md");
  if (!existsSync(skillPath)) {
    errors.push(`Missing bundled skill file: ${skillPath}`);
  }
}

function collectTsFiles(dir) {
  const results = [];
  if (!existsSync(dir)) return results;
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    const stat = statSync(full);
    if (stat.isDirectory()) {
      results.push(...collectTsFiles(full));
    } else if (entry.endsWith(".ts")) {
      results.push(full);
    }
  }
  return results;
}

const sourceFiles = collectTsFiles(join(repoRoot, "src"));
const testFiles = collectTsFiles(join(repoRoot, "tests"));

for (const file of [...sourceFiles, ...testFiles]) {
  const content = readFileSync(file, "utf8");
  const lines = content.split("\n");
  lines.forEach((line, idx) => {
    if (/\bdebugger\b/.test(line)) {
      errors.push(`${file}:${idx + 1}: disallowed debugger statement`);
    }
  });
}

// Disallow stray console.log inside non-CLI library modules
for (const file of sourceFiles) {
  if (file.endsWith("/app.ts") || file.endsWith("/cli.ts")) continue;
  const content = readFileSync(file, "utf8");
  const lines = content.split("\n");
  lines.forEach((line, idx) => {
    if (/\bconsole\.log\s*\(/.test(line)) {
      errors.push(`${file}:${idx + 1}: disallowed console.log in library module`);
    }
  });
}

if (errors.length > 0) {
  console.error("Lint checks failed:\n" + errors.map((e) => `  - ${e}`).join("\n"));
  process.exit(1);
}

console.log(`Lint passed (${sourceFiles.length} src files, ${testFiles.length} test files, ${requiredSkills.length} bundled skills)`);
