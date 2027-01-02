// The page for principals quotes test results. They have to be the ones in the scoring's README.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { ABOUT } from "../js/about.js";

const readme = readFileSync(new URL("../scoring/README.md", import.meta.url), "utf8");

test("the numbers on the page are the README's", () => {
  const rows = ABOUT.flatMap(([, ...blocks]) => blocks).find((b) => b.rows).rows;
  const from = [
    ["Before the first mark", "US high schools, 1993 to 2004", /27% of them failed a class/],
    ["Before the first mark", "US high schools, 1971 to 1983", /24% of the years had a failed class/],
    ["Midterm", "China", /half of them failed a class/],
    ["End of the first quarter", "Brazil", /47% did in the first semester/],
  ];
  assert.equal(rows.length, from.length);
  for (const [i, [when, records, all]] of from.entries()) {
    const line = readme.split("\n").find((l) => l.startsWith(`| ${when} | ${records} |`));
    const [, , simple, ours] = line.split("|").slice(3).map(parseFloat);
    assert.deepEqual(rows[i].slice(1, 3).map(Number), [ours, simple].map(Math.round), rows[i][0]);
    assert.match(readme, all);
    assert.equal(rows[i][3], all.source.match(/^\d+/)?.[0] ?? "50");
  }
});
