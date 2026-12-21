import { spawnSync, spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const dist = path.join(root, "dist", "web", "index.html");

if (!fs.existsSync(path.join(root, "node_modules"))) {
  console.error("Dependencies are missing. Run: npm install");
  process.exit(1);
}

if (!fs.existsSync(dist)) {
  console.log("Building the web client once...");
  const build = spawnSync(process.platform === "win32" ? "npx.cmd" : "npx", ["vite", "build"], {
    cwd: root,
    stdio: "inherit",
    shell: process.platform === "win32",
  });
  if (build.status !== 0) {
    console.error("Build failed. Fix the error above, then run npm start again.");
    process.exit(build.status ?? 1);
  }
}

const extraArgs = process.argv.slice(2);
const child = spawn(process.execPath, ["--import", "tsx", "src/server/index.ts", "--open", ...extraArgs], {
  cwd: root,
  stdio: "inherit",
  env: process.env,
});
child.on("exit", (code) => process.exit(code ?? 0));
