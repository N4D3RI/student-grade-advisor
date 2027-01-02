// Small tests for the text in a cell or a header, and for a grade. Used wherever files are read.

import { readMark } from "../scoring/facts.js";

export const isFailing = (mark, passingPercent) => readMark(mark, passingPercent, 0) === "failing";

// Some exports write a header as "student.lastName", "[1]Student_Number" or "[courses]Course_Name".
const PERSON = /teacher|staff|counselor|parent|guardian|contact/i;
export const plain = (s) => s.trim().replace(/^\[(\w+)\]|^(\w+)\.(?=\w)/, (all) => (PERSON.test(all) ? `${all} ` : "")).replace(/([a-z])([A-Z])/g, "$1 $2").toLowerCase().replace(/%/g, " percent ").replace(/#/g, " number ").replace(/[^a-z0-9]+/g, " ").trim();

// Passed, left, or never graded. The class cannot be failed, so it is not counted at all.
export const NOT_GRADED = new Set(["P", "PASS", "S", "W", "WD", "WP", "W/P", "NG", "CR", "CDM", "EX", "AU", "AUD"]);
// Normal in an export, but no mark yet.
export const NO_GRADE = new Set(["", "-", "--", "N/A", "NA", "I", "INC", "NM"]);
// Not passed, no credit, unsatisfactory, or left while failing. That is what these mean in North
// Carolina, Virginia and San Francisco. The counselor sees each one in a file and can say otherwise.
export const FAILED = new Set(["NP", "NC", "U", "WF", "W/F", "FF", "FA", "FAIL", "FAILED"]);
export const isCode = (v) => [NOT_GRADED, NO_GRADE, FAILED].some((codes) => codes.has(v.toUpperCase()));

// Spreading a long list into Math.max() fails from about 120,000 numbers on.
export const largest = (numbers) => numbers.reduce((a, b) => Math.max(a, b), -Infinity);

export const cell = (row, i) => (row.cells[i] ?? "").trim();
export const isPercent = (v) => /^\d+(\.\d+)?\s*%?$/.test(v) && parseFloat(v) <= 120;
export const isLetter = (v) => /^([A-D][+-]?|[EF])$/i.test(v);
export const isGrade = (v) => isPercent(v) || isLetter(v);
// Zeros do not say that a column has percentages. Some systems fill in 0 beside a letter.
export const percents = (rows, i) => rows.filter((r) => isPercent(cell(r, i)) && parseFloat(cell(r, i)) > 0).length;

// The grade level in a cell, such as "9", "09", "9th grade" or "Freshman", or null.
export function levelIn(text) {
  const named = ["freshman", "sophomore", "junior", "senior"].indexOf(text.toLowerCase());
  const level = named >= 0 ? 9 + named : Number(/^(?:grade\s*)?(\d{1,2})(?:st|nd|rd|th)?(?:\s*grade)?$/i.exec(text)?.[1]);
  return level >= 1 && level <= 12 ? level : null;
}
