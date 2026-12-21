import { spawn } from "node:child_process";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const npx = process.platform === "win32" ? "npx.cmd" : "npx";
const lan = process.argv.includes("--lan") || /^(1|true|yes|on)$/i.test(process.env.RECAST_LAN ?? "");
const env = { ...process.env, ...(lan ? { RECAST_LAN: "1" } : {}) };

const server = spawn(npx, ["tsx", "watch", "src/server/index.ts"], {
  cwd: root,
  stdio: "inherit",
  shell: process.platform === "win32",
  env,
});
const web = spawn(npx, ["vite"], {
  cwd: root,
  stdio: "inherit",
  shell: process.platform === "win32",
  env,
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

function networkUrls(port) {
  const out = [];
  for (const [name, entries] of Object.entries(os.networkInterfaces())) {
    for (const entry of entries ?? []) {
      if (entry.family !== "IPv4" || entry.internal) continue;
      if (entry.address.startsWith("169.254.")) continue;
      out.push({ name, url: `http://${entry.address}:${port}` });
    }
  }
  return out;
}

setTimeout(() => {
  console.log("\n  Recast dev client: http://127.0.0.1:5173");
  if (lan) {
    const urls = networkUrls(5173);
    if (urls.length > 0) {
      console.log("  On your phone (same Wi-Fi):");
      for (const entry of urls) console.log(`    ${entry.name.padEnd(18)} ${entry.url}`);
    } else {
      console.log("  LAN mode is on, but no non-loopback IPv4 address was found.");
    }
    console.log("  LAN access is on — anyone on this network with the link can edit these sessions.\n");
  } else {
    console.log("  Loopback only. Use `npm run dev:lan` to open it from your phone.\n");
  }
}, 1500);
