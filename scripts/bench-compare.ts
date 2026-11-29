import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

interface Sample {
  name: string;
  p50: number;
  p95: number;
  iterations: number;
}

interface Report {
  generated_at: string;
  database: { bytes: number; sessions: number; messages: number; parts: number };
  samples: Sample[];
}

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const beforePath = process.argv[2] ?? path.join(root, "bench", "baseline.json");
const afterPath = process.argv[3] ?? path.join(root, "bench", "last.json");

const before = JSON.parse(fs.readFileSync(beforePath, "utf8")) as Report;
const after = JSON.parse(fs.readFileSync(afterPath, "utf8")) as Report;
const beforeByName = new Map(before.samples.map((sample) => [sample.name, sample]));

console.log(`baseline ${before.generated_at}  ${(before.database.bytes / 1024 / 1024).toFixed(1)} MB`);
console.log(`after    ${after.generated_at}  ${(after.database.bytes / 1024 / 1024).toFixed(1)} MB`);
console.log("");
console.log("| Endpoint | Before p50 | After p50 | Change | Before p95 | After p95 |");
console.log("| --- | ---: | ---: | ---: | ---: | ---: |");
for (const sample of after.samples) {
  const previous = beforeByName.get(sample.name);
  if (!previous) continue;
  const delta = sample.p50 - previous.p50;
  const speedup = sample.p50 > 0 ? previous.p50 / sample.p50 : 0;
  const change =
    Math.abs(delta) <= 5
      ? "~same"
      : speedup >= 1.05
        ? `${speedup.toFixed(1)}× faster`
        : `${(Math.abs(delta)).toFixed(1)} ms slower`;
  console.log(
    `| ${sample.name} | ${previous.p50.toFixed(1)} ms | ${sample.p50.toFixed(1)} ms | ${change} | ${previous.p95.toFixed(1)} ms | ${sample.p95.toFixed(1)} ms |`,
  );
}

const changed = after.samples.filter((sample) => {
  const previous = beforeByName.get(sample.name);
  return previous && previous.p50 > 0 && sample.p50 / previous.p50 > 1.25 && sample.p50 - previous.p50 > 5;
});
if (changed.length > 0) {
  console.log("");
  console.error(`regressions over 25%: ${changed.map((sample) => sample.name).join(", ")}`);
  process.exitCode = 1;
}
