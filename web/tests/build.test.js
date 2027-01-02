// The site in one file, for schools without a web server.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readdirSync } from "node:fs";
import { test } from "node:test";
import { bundle, singleFile } from "../build.js";
import { RULESET } from "../scoring/rules.js";
import { scoreAll } from "../scoring/score.js";

test("one file has everything and may run nothing else", () => {
  const html = singleFile();
  for (const file of readdirSync(new URL("../js", import.meta.url))) assert.ok(html.includes(`modules["js/${file}"] = `), file);
  assert.doesNotMatch(html, /<script[^>]* src=|<link rel="stylesheet"|^(import|export) /m);
  const hash = (tag) => createHash("sha256").update(html.match(new RegExp(`<${tag}[^>]*>([\\s\\S]*)</${tag}>`))[1]).digest("base64");
  const [, rules] = html.match(/Content-Security-Policy" content="([^"]+)"/);
  assert.equal(rules, `default-src 'none'; script-src 'sha256-${hash("script")}'; style-src 'sha256-${hash("style")}'; img-src data:; connect-src 'none'; form-action 'none'; base-uri 'none'`);
});

test("the code in one file does what the modules do", async () => {
  const { default: modules } = await import(`data:text/javascript,${encodeURIComponent(`${bundle("scoring/score.js")}\nexport default modules;`)}`);
  const students = [95, 71, 58, 12].map((mark, i) => ({ studentId: `S${i}`, gradeLevel: 9 + i, daysAbsent: 4 * i, daysEnrolled: 40, prior: { gpa: 3.5 - i, failedClasses: i }, courses: [{ name: "Art", mark: 90 }, { name: "Algebra", mark }] }));
  const context = { schoolDaysElapsed: 40, termDays: 90, passingPercent: 60 };
  const own = scoreAll(students, context, RULESET);
  assert.match(JSON.stringify(own), /"order":1/);
  assert.deepEqual(modules["scoring/score.js"].scoreAll(students, context, RULESET), own);
});
