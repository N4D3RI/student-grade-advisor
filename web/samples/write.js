// Rewrites the CSV files in this folder from js/sample.js. Run with: npm run samples
import { writeFileSync } from "node:fs";
import { sampleFiles } from "../js/sample.js";

for (const { name, text } of [...sampleFiles({ earlier: true }), ...sampleFiles()]) writeFileSync(new URL(name, import.meta.url), text);
