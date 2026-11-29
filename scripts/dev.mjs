import { spawn } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const npx = process.platform === "win32" ? "npx.cmd" : "npx";

const server = spawn(npx, ["tsx", "watch", "src/server/index.ts"], {
  cwd: root,
  stdio: "inherit",
  shell: process.platform === "win32",
});
const web = spawn(npx, ["vite"], {
  cwd: root,
  stdio: "inherit",
  shell: process.platform === "win32",
});

const shutdown = () => {
  server.kill();
  web.kill();
  process.exit(0);
};
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
server.on("exit", (code) => {
  if (code && code !== 0) shutdown();
});
web.on("exit", (code) => {
  if (code && code !== 0) shutdown();
});

setTimeout(() => {
  console.log("\n  Recast dev client: http://127.0.0.1:5173\n");
}, 1500);
