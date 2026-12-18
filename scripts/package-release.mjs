import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  cpSync,
  existsSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(__dirname, "..");

function parseOutDir(args) {
  for (let i = 0; i < args.length; i++) {
    if (args[i] === "--out" && args[i + 1]) {
      return resolve(args[i + 1]);
    }
  }
  return join(repoRoot, "release-artifacts");
}

function resolveDependencyDir(fromPkgDir, depName) {
  const candidates = [
    join(dirname(fromPkgDir), depName),
    join(fromPkgDir, "node_modules", depName),
    join(repoRoot, "node_modules", depName),
  ];

  // For scoped packages inside .pnpm/<scope+name>@ver/node_modules/<dep>
  if (dirname(fromPkgDir).endsWith("node_modules") === false) {
    candidates.unshift(join(dirname(dirname(fromPkgDir)), depName));
  }

  for (const candidate of candidates) {
    if (existsSync(candidate)) {
      return realpathSync(candidate);
    }
  }
  return undefined;
}

function copyProdNodeModules(stageRoot) {
  const rootPkg = JSON.parse(readFileSync(join(repoRoot, "package.json"), "utf8"));
  const rootNodeModules = join(stageRoot, "node_modules");
  mkdirSync(rootNodeModules, { recursive: true });

  const hoisted = new Map();
  const visitedEdges = new Set();

  function installFrom(pkgDir, targetNodeModulesDir, includeOptional) {
    const pkgJsonPath = join(pkgDir, "package.json");
    if (!existsSync(pkgJsonPath)) return;
    const pkgJson = JSON.parse(readFileSync(pkgJsonPath, "utf8"));
    const deps = {
      ...(pkgJson.dependencies ?? {}),
      ...(includeOptional ? pkgJson.optionalDependencies ?? {} : {}),
    };

    for (const depName of Object.keys(deps)) {
      const resolvedDir = resolveDependencyDir(pkgDir, depName);
      if (!resolvedDir) {
        if (pkgJson.optionalDependencies && depName in pkgJson.optionalDependencies) {
          continue;
        }
        throw new Error(`Missing production dependency "${depName}" required by "${pkgJson.name ?? pkgDir}"`);
      }

      const existingHoisted = hoisted.get(depName);
      let destDir;
      let nextNestedDir;

      if (!existingHoisted) {
        hoisted.set(depName, resolvedDir);
        destDir = join(rootNodeModules, depName);
        nextNestedDir = join(destDir, "node_modules");
      } else if (existingHoisted === resolvedDir) {
        continue;
      } else {
        destDir = join(targetNodeModulesDir, depName);
        nextNestedDir = join(destDir, "node_modules");
      }

      const edgeKey = `${destDir}<-${resolvedDir}`;
      if (visitedEdges.has(edgeKey)) continue;
      visitedEdges.add(edgeKey);

      mkdirSync(dirname(destDir), { recursive: true });
      cpSync(resolvedDir, destDir, {
        recursive: true,
        dereference: true,
        filter: (src) => {
          const rel = src.slice(resolvedDir.length);
          return !rel.startsWith("/node_modules") && !rel.startsWith("\\node_modules");
        },
      });

      installFrom(resolvedDir, nextNestedDir, true);
    }
  }

  for (const depName of Object.keys(rootPkg.dependencies ?? {})) {
    const resolvedDir = resolveDependencyDir(repoRoot, depName);
    if (!resolvedDir) {
      throw new Error(`Missing root production dependency "${depName}". Run pnpm install first.`);
    }
    hoisted.set(depName, resolvedDir);
    const destDir = join(rootNodeModules, depName);
    mkdirSync(dirname(destDir), { recursive: true });
    cpSync(resolvedDir, destDir, {
      recursive: true,
      dereference: true,
      filter: (src) => {
        const rel = src.slice(resolvedDir.length);
        return !rel.startsWith("/node_modules") && !rel.startsWith("\\node_modules");
      },
    });
    installFrom(resolvedDir, join(destDir, "node_modules"), true);
  }
}

function sha256File(filePath) {
  const hash = createHash("sha256");
  hash.update(readFileSync(filePath));
  return hash.digest("hex");
}

const outDir = parseOutDir(process.argv.slice(2));
const pkg = JSON.parse(readFileSync(join(repoRoot, "package.json"), "utf8"));
const version = pkg.version;

if (!existsSync(join(repoRoot, "dist", "cli.js"))) {
  throw new Error("dist/cli.js is missing. Run pnpm run build before packaging.");
}

rmSync(outDir, { recursive: true, force: true });
mkdirSync(outDir, { recursive: true });

const stageParent = join(outDir, ".stage");
const bundleName = `fa-v${version}`;
const stageDir = join(stageParent, bundleName);
mkdirSync(stageDir, { recursive: true });

for (const item of ["dist", "skills", "package.json", "pnpm-lock.yaml", "pnpm-workspace.yaml", "README.md", "LICENSE"]) {
  const src = join(repoRoot, item);
  if (existsSync(src)) {
    cpSync(src, join(stageDir, item), { recursive: true, dereference: true });
  }
}

copyProdNodeModules(stageDir);

const tgzName = `${bundleName}.tar.gz`;
const zipName = `${bundleName}.zip`;
const tgzPath = join(outDir, tgzName);
const zipPath = join(outDir, zipName);

execFileSync("tar", ["-czf", tgzPath, "-C", stageParent, bundleName]);
execFileSync("zip", ["-qr", zipPath, bundleName], { cwd: stageParent });

rmSync(stageParent, { recursive: true, force: true });

const checksums = [
  `${sha256File(tgzPath)}  ${tgzName}`,
  `${sha256File(zipPath)}  ${zipName}`,
  "",
].join("\n");
writeFileSync(join(outDir, "SHA256SUMS.txt"), checksums, "utf8");

console.log(`Packaged ${tgzName} and ${zipName} into ${outDir}`);
