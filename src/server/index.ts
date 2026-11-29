import express from "express";
import compression from "compression";
import fs from "node:fs";
import path from "node:path";
import { randomBytes } from "node:crypto";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { loadConfig, ensureDirs, APP_VERSION, type Paths } from "./config";
import { createApi, type ApiContext } from "./api";
import { initRepo } from "./repo";
import { setDbPath, closeConnections, inspectSchema, quickCheck } from "./db";
import { recoverPendingSwap } from "./journal";
import { prewarmProcessCache } from "./opencode";
import { buildAgents } from "./agents";
import type { RecoveryReport } from "../shared/types";

const here = path.dirname(fileURLToPath(import.meta.url));
const webDist = path.resolve(here, "../../dist/web");

async function main(): Promise<void> {
  const openBrowser = process.argv.includes("--open");
  const { config, paths } = loadConfig();
  ensureDirs(paths);
  initRepo(paths);

  const dbPath = config.db_path!;
  let recovery: RecoveryReport | null = null;
  try {
    recovery = recoverPendingSwap(paths, dbPath);
  } catch (error) {
    console.warn(`[recast] recovery check failed: ${(error as Error).message}`);
  }
  try {
    setDbPath(dbPath);
    inspectSchema(true);
    if (fs.existsSync(dbPath)) quickCheck();
  } catch (error) {
    console.warn(`[recast] database not ready: ${(error as Error).message}`);
  }
  cleanupTempFiles(dbPath);
  // The first /status call is on the boot path. Warming the process list here
  // keeps that request from paying the ~300 ms Windows process enumeration.
  prewarmProcessCache();

  const token = randomBytes(32).toString("hex");
  const ctx: ApiContext = {
    paths,
    config,
    token,
    port: 0,
    startedAt: Date.now(),
    recovery,
    openingDb: dbPath,
    openBrowser,
  };

  const app = express();
  app.disable("x-powered-by");
  app.use(compression({ threshold: 1024 }));
  app.use((_req, res, next) => {
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Referrer-Policy", "no-referrer");
    res.setHeader("X-Frame-Options", "DENY");
    res.setHeader("Permissions-Policy", "camera=(), microphone=(), geolocation=()");
    next();
  });
  app.use(express.json({ limit: "32mb", strict: true }));
  app.use("/api", createApi(ctx));

  if (fs.existsSync(webDist)) {
    // Vite fingerprints every asset. Fingerprinted files can be cached forever;
    // index.html must always be revalidated so a rebuild is picked up.
    app.use(express.static(webDist, {
      index: false,
      maxAge: "1y",
      immutable: true,
      setHeaders: (res, filePath) => {
        if (filePath.endsWith("index.html")) res.setHeader("Cache-Control", "no-cache");
      },
    }));
    app.get(/^(?!\/api).*/, (_req, res) => {
      res.setHeader("Cache-Control", "no-cache");
      res.setHeader(
        "Content-Security-Policy",
        "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; script-src 'self'; connect-src 'self'; font-src 'self' data:; frame-ancestors 'none'",
      );
      res.sendFile(path.join(webDist, "index.html"));
    });
  } else {
    app.get(/^(?!\/api).*/, (_req, res) => {
      res.type("text/plain").send(
        [
          "Recast API is running, but the web client has not been built.",
          "",
          "Development:  npm run dev",
          "Production:   npm run build && npm start",
        ].join("\n"),
      );
    });
  }

  const port = await listen(app, config.port);
  ctx.port = port;
  const url = `http://127.0.0.1:${port}`;
  printBanner({ url, dbPath, dataDir: paths.dataDir, schemaCompatible: safeCompatible(), recovery, agents: agentSummary(paths, dbPath) });
  if (openBrowser) openUrl(url);

  const shutdown = (): void => {
    closeConnections();
    process.exit(0);
  };
  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);
}

function safeCompatible(): boolean {
  try {
    return inspectSchema().compatible;
  } catch {
    return false;
  }
}

function listen(app: express.Express, preferred: number): Promise<number> {
  return new Promise((resolve, reject) => {
    let attempt = 0;
    const tryPort = (port: number): void => {
      const server = app.listen(port, "127.0.0.1");
      server.once("listening", () => resolve(port));
      server.once("error", (error: NodeJS.ErrnoException) => {
        if (error.code === "EADDRINUSE" && attempt < 12) {
          attempt += 1;
          tryPort(port + 1);
        } else {
          reject(error);
        }
      });
    };
    tryPort(preferred);
  });
}

function printBanner(input: {
  url: string;
  dbPath: string;
  dataDir: string;
  schemaCompatible: boolean;
  recovery: RecoveryReport | null;
  agents: string;
}): void {
  const lines = [
    "",
    `  Recast ${APP_VERSION}`,
    `  ${input.url}`,
    "",
    `  database   ${input.dbPath}`,
    `  workspace  ${input.dataDir}`,
    `  schema     ${input.schemaCompatible ? "compatible" : "not editable — open the app for details"}`,
  ];
  if (input.agents) lines.push(`  agents     ${input.agents}`);
  if (input.recovery?.needed) {
    lines.push(`  recovery   ${input.recovery.recovered ? "completed" : "needs attention"}`);
  }
  lines.push("");
  console.log(lines.join("\n"));
}

function agentSummary(paths: Paths, dbPath: string): string {
  try {
    const response = buildAgents({ paths, dbPath }, true);
    return response.agents
      .map((agent) => `${agent.name} ${agent.status === "missing" ? "not found" : agent.session_count}`)
      .join(" · ");
  } catch {
    return "";
  }
}

function openUrl(url: string): void {
  try {
    if (process.platform === "win32") {
      spawn("cmd", ["/c", "start", "", url], { detached: true, stdio: "ignore", windowsHide: true }).unref();
    } else if (process.platform === "darwin") {
      spawn("open", [url], { detached: true, stdio: "ignore" }).unref();
    } else {
      spawn("xdg-open", [url], { detached: true, stdio: "ignore" }).unref();
    }
  } catch {
    // The URL is printed above; opening the browser is a convenience.
  }
}

function cleanupTempFiles(dbPath: string): void {
  const dir = path.dirname(dbPath);
  const cutoff = Date.now() - 24 * 60 * 60 * 1000;
  try {
    for (const name of fs.readdirSync(dir)) {
      if (!/\.recast-(swap|new|old)-\d+/.test(name)) continue;
      const full = path.join(dir, name);
      try {
        if (fs.statSync(full).mtimeMs < cutoff) fs.rmSync(full, { force: true });
      } catch {
        // leave it
      }
    }
  } catch {
    // ignore
  }
}

export { type Paths };

main().catch((error) => {
  console.error("[recast] failed to start", error);
  process.exit(1);
});
