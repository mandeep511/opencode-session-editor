import path from "node:path";
import { createDemoDb } from "../tests/fixtures";

const target = process.argv[2] ?? path.join(process.env.TEMP ?? ".", "recast-demo", "opencode.db");
createDemoDb(target);
console.log(`Demo database written to ${target}`);
console.log("");
console.log("Open it with:");
console.log(`  $env:RECAST_DB="${target}"; npm start`);
