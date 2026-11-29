import { execFileSync } from "node:child_process";

try {
  execFileSync("git", ["rev-parse", "--show-toplevel"], { stdio: "ignore" });
  execFileSync("git", ["config", "core.hooksPath", ".githooks"], { stdio: "inherit" });
  console.info("hooks:install: Git now runs .githooks/pre-push");
  console.info("hooks:install: push again to refresh the generated ledger before publishing");
} catch {
  console.error("hooks:install: run this inside the Recast Git repository");
  process.exit(1);
}
