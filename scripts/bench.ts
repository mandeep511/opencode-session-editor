import { spawn, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createBenchDb } from "../bench/fixtures";

interface Sample {
  name: string;
  unit: "ms";
  iterations: number;
  min: number;
  p50: number;
  p95: number;
  mean: number;
  max: number;
  samples: number[];
}

interface BenchReport {
  generated_at: string;
  node: string;
  platform: string;
  database: { path: string; bytes: number; sessions: number; messages: number; parts: number };
  samples: Sample[];
}

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const args = process.argv.slice(2);
const outFile = valueOf("--out") ?? path.join(root, "bench", "last.json");
const dbArg = valueOf("--db");
const reuse = args.includes("--reuse");
const workspace = path.join(os.tmpdir(), "recast-bench-work");
fs.mkdirSync(workspace, { recursive: true });
const dbPath = dbArg ? path.resolve(dbArg) : path.join(workspace, "opencode.db");

let dbInfo = { sessions: 0, messages: 0, parts: 0 };
if (!reuse || !fs.existsSync(dbPath)) {
  console.log(`building benchmark database at ${dbPath} …`);
  const started = performance.now();
  const created = createBenchDb(dbPath);
  dbInfo = { sessions: created.sessions, messages: created.messages, parts: created.parts };
  console.log(`database ready in ${((performance.now() - started) / 1000).toFixed(1)}s (${(created.bytes / 1024 / 1024).toFixed(1)} MB)`);
} else {
  console.log(`reusing benchmark database at ${dbPath}`);
}

const port = 5700 + Math.floor(Math.random() * 200);
const home = path.join(workspace, "recast-home");
const child = spawn(process.execPath, ["--import", "tsx", "src/server/index.ts"], {
  cwd: root,
  env: {
    ...process.env,
    NODE_ENV: "benchmark",
    RECAST_DB: dbPath,
    RECAST_HOME: home,
    RECAST_PORT: String(port),
  },
  stdio: ["ignore", "pipe", "pipe"],
});
const logs: string[] = [];
child.stdout?.on("data", (chunk) => logs.push(String(chunk)));
child.stderr?.on("data", (chunk) => logs.push(String(chunk)));

try {
  const base = await waitForServer(child, port, logs);
  const token = (await (await fetch(`${base}/api/token`)).json() as { token: string }).token;
  const api = async (route: string, init: RequestInit = {}): Promise<{ status: number; body: any; bytes: number }> => {
    const response = await fetch(`${base}/api${route}`, {
      ...init,
      headers: { "content-type": "application/json", "x-recast-token": token, ...(init.headers ?? {}) },
    });
    const text = await response.text();
    return { status: response.status, body: text ? JSON.parse(text) : null, bytes: Buffer.byteLength(text) };
  };

  const sessions = (await api("/sessions?q=")).body.sessions as { id: string; message_count: number }[];
  const big = [...sessions].sort((a, b) => b.message_count - a.message_count)[0]!;
  console.log(`benchmarking session ${big.id} (${big.message_count} messages)`);
  const manifest = (await api(`/session/${big.id}`)).body;
  const total = manifest.counts.messages as number;
  const start = Math.max(0, total - 60);

  const samples: Sample[] = [];
  const measure = async (
    name: string,
    iterations: number,
    run: (index: number) => Promise<unknown>,
    options: { warmup?: number; gapMs?: number } = {},
  ): Promise<void> => {
    const warmup = options.warmup ?? 2;
    for (let index = 0; index < warmup; index += 1) await run(index);
    const values: number[] = [];
    for (let index = 0; index < iterations; index += 1) {
      const started = performance.now();
      await run(index);
      values.push(performance.now() - started);
      if (options.gapMs) await sleep(options.gapMs);
    }
    samples.push(summarize(name, values));
    console.log(`  ${name.padEnd(34)} p50 ${fmt(values, 0.5)}  p95 ${fmt(values, 0.95)}`);
  };

  await measure("GET /status (warm)", 12, () => api("/status"), { warmup: 0 });
  await measure("GET /sessions?q=", 15, () => api("/sessions?q="));
  await measure("GET /sessions?q=benchmark", 15, () => api("/sessions?q=benchmark"));
  await measure("GET /projects", 10, () => api("/projects"));
  await measure("GET /session/:id (manifest)", 6, () => api(`/session/${big.id}`), { warmup: 1 });
  await measure("GET /session/:id/messages", 12, () => api(`/session/${big.id}/messages?offset=${start}&limit=60`));
  await measure("GET /session/:id/search", 6, () => api(`/session/${big.id}/search?q=ipsum`), { warmup: 1 });

  // Validation is debounced by the client and fires after every burst of edits.
  // The first call pays for the full session hash; later calls should reuse it.
  const title = manifest.session.title as string;
  await measure(
    "POST /validate (title edit, 450ms apart)",
    6,
    async (index) => {
      const response = await api("/validate", {
        method: "POST",
        body: JSON.stringify({
          session_id: big.id,
          base_hash: manifest.base_hash,
          draft: { session: { title: `${title} #${index}` }, messages: [], deleted_message_ids: [] },
          touch_session: false,
        }),
      });
      if (response.status !== 200) throw new Error(`validate failed: ${response.status} ${JSON.stringify(response.body)}`);
    },
    { warmup: 0, gapMs: 450 },
  );

  const report: BenchReport = {
    generated_at: new Date().toISOString(),
    node: process.version,
    platform: `${process.platform} ${process.arch}`,
    database: { path: dbPath, bytes: fs.statSync(dbPath).size, ...dbInfo },
    samples,
  };
  fs.mkdirSync(path.dirname(outFile), { recursive: true });
  fs.writeFileSync(outFile, `${JSON.stringify(report, null, 2)}\n`, "utf8");
  console.log(`\nwrote ${outFile}`);

  const assertFile = path.join(root, "bench", "budgets.json");
  if (args.includes("--assert") && fs.existsSync(assertFile)) {
    const budgets = JSON.parse(fs.readFileSync(assertFile, "utf8")) as Record<string, { p50?: number; p95?: number }>;
    const failures: string[] = [];
    for (const sample of samples) {
      const budget = budgets[sample.name];
      if (!budget) continue;
      if (budget.p50 !== undefined && sample.p50 > budget.p50) failures.push(`${sample.name} p50 ${sample.p50.toFixed(1)}ms > ${budget.p50}ms`);
      if (budget.p95 !== undefined && sample.p95 > budget.p95) failures.push(`${sample.name} p95 ${sample.p95.toFixed(1)}ms > ${budget.p95}ms`);
    }
    if (failures.length > 0) {
      console.error(`\nperformance budget exceeded:\n${failures.map((line) => `  - ${line}`).join("\n")}`);
      process.exitCode = 1;
    } else {
      console.log("performance budgets met");
    }
  }
} finally {
  await stop(child);
}

function valueOf(flag: string): string | undefined {
  const index = args.indexOf(flag);
  return index === -1 ? undefined : args[index + 1];
}

function summarize(name: string, values: number[]): Sample {
  const sorted = [...values].sort((a, b) => a - b);
  const at = (fraction: number): number => sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * fraction))] ?? 0;
  return {
    name,
    unit: "ms",
    iterations: values.length,
    min: sorted[0] ?? 0,
    p50: at(0.5),
    p95: at(0.95),
    mean: values.reduce((sum, value) => sum + value, 0) / Math.max(1, values.length),
    max: sorted[sorted.length - 1] ?? 0,
    samples: values.map((value) => Math.round(value * 10) / 10),
  };
}

function fmt(values: number[], fraction: number): string {
  const sorted = [...values].sort((a, b) => a - b);
  const value = sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * fraction))] ?? 0;
  return `${value.toFixed(1)}ms`;
}

async function waitForServer(child: ChildProcess, port: number, logs: string[]): Promise<string> {
  const base = `http://127.0.0.1:${port}`;
  for (let attempt = 0; attempt < 600; attempt += 1) {
    if (child.exitCode !== null) throw new Error(`server exited early\n${logs.join("")}`);
    try {
      const response = await fetch(`${base}/api/token`);
      if (response.ok) return base;
    } catch {
      // not up yet
    }
    await sleep(100);
  }
  throw new Error(`server did not start\n${logs.join("")}`);
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function stop(child: ChildProcess): Promise<void> {
  if (child.exitCode !== null) return;
  child.kill();
  for (let attempt = 0; attempt < 50; attempt += 1) {
    if (child.exitCode !== null) return;
    await sleep(100);
  }
  child.kill("SIGKILL");
}
