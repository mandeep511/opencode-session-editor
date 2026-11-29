#!/usr/bin/env node
/**
 * Verify the Lean 4 proof layer in `formal/`.
 *
 * Locates `lake` (PATH first, then the elan install directory), runs
 * `lake build` inside `formal/` with inherited stdio, and exits non-zero when
 * the proofs do not compile.
 *
 * Usage:  node scripts/verify-lean.mjs
 * Env:    LAKE=/path/to/lake   override the detected binary
 */
import { spawnSync } from "node:child_process";
import { existsSync, statSync } from "node:fs";
import { delimiter, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const repoRoot = resolve(fileURLToPath(new URL("..", import.meta.url)));
const formalDir = join(repoRoot, "formal");
const lakefile = join(formalDir, "lakefile.toml");

const isWindows = process.platform === "win32";

function executableNames() {
  return isWindows ? ["lake.exe", "lake.cmd", "lake.bat", "lake"] : ["lake"];
}

function isExecutableFile(path) {
  try {
    return statSync(path).isFile();
  } catch {
    return false;
  }
}

/** Search PATH first, then the default elan install location. */
function findLake() {
  const names = executableNames();
  const pathDirectories = (process.env.PATH ?? "").split(delimiter).filter(Boolean);
  for (const directory of pathDirectories) {
    for (const name of names) {
      const candidate = join(directory, name);
      if (isExecutableFile(candidate)) return candidate;
    }
  }

  const home = process.env.USERPROFILE ?? process.env.HOME ?? "";
  if (home) {
    for (const name of names) {
      const candidate = join(home, ".elan", "bin", name);
      if (isExecutableFile(candidate)) return candidate;
    }
  }

  return null;
}

function fail(message) {
  console.error(`\nverify-lean: ${message}`);
  process.exit(1);
}

if (!existsSync(lakefile)) {
  fail(`missing ${lakefile}; run this script from a checkout that contains the formal/ proof project.`);
}

const lake = process.env.LAKE && process.env.LAKE.trim() !== "" ? process.env.LAKE : findLake();
if (!lake) {
  fail(
    [
      "could not find `lake`.",
      "Install the Lean toolchain with elan (https://leanprover.github.io/lean4/doc/setup.html):",
      "  - Windows: irm https://elan.lean-lang.org/elan-init.ps1 | iex",
      "  - macOS/Linux: curl https://elan.lean-lang.org/elan-init.sh -sSf | sh",
      "then re-run this script, or pass LAKE=/path/to/lake.",
    ].join("\n"),
  );
}

console.log(`verify-lean: using ${lake}`);
console.log(`verify-lean: running \`lake build\` in ${formalDir}`);

const result = spawnSync(lake, ["build"], {
  cwd: formalDir,
  stdio: "inherit",
  windowsHide: true,
});

if (result.error) {
  fail(`could not run lake: ${result.error.message}`);
}

if (result.status !== 0) {
  const how = result.signal ? `was killed by ${result.signal}` : `exited with code ${result.status}`;
  fail(`lake build ${how}. The Lean proofs do not compile (see the errors above).`);
}

console.log("\nverify-lean: PASS — every theorem in formal/ builds.");
console.log("verify-lean: see docs/FORMAL.md for what is modelled and what is not.");
