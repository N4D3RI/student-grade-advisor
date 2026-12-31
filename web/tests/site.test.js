import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { test } from "node:test";

import { missingText, nextStep, reasonText } from "../js/advice.js";
import { guessMapping, mappingProblems, readTable } from "../js/columns.js";
import { decode, parseCsv } from "../js/csv.js";
import * as log from "../js/records.js";
import { buildRoster, forScoring } from "../js/roster.js";
import { sampleFiles } from "../js/sample.js";
import { RULESET } from "../scoring/rules.js";
import { scoreAll } from "../scoring/score.js";

const SETTINGS = { term: "Fall", termEnds: "2027-01-22", recordsDate: "2026-12-01", passingMark: 60, schoolDays: null };
const context = (s = SETTINGS) => ({ recordsDate: s.recordsDate, schoolDaysElapsed: s.schoolDays, passingPercent: s.passingMark });
const read = (csv, settings = SETTINGS) => buildRoster([].concat(csv).map((t, i) => readTable(`f${i}.csv`, t)), settings);
const score = (roster) => scoreAll(roster.students.map(forScoring), context(roster.settings), RULESET);
const cells = (text) => parseCsv(text).map((r) => r.cells);

test("csv: quotes, line breaks, blank lines, other separators", () => {
  assert.deepEqual(cells('\uFEFFa,b\r\n"x, ""y""","1\n2"\r\n\r\n'), [["a", "b"], ['x, "y"', "1\n2"]]);
  assert.deepEqual(cells("a;b\n1,5;2"), [["a", "b"], ["1,5", "2"]]);
  assert.deepEqual(parseCsv('a,b\n"1\n2",3\n4,5').map((r) => r.line), [1, 2, 4]);
  assert.throws(() => parseCsv('a,b\n"open,1'), /line 2/);
});

test("decode: Windows names, UTF-16 and Excel workbooks", () => {
  assert.equal(decode(Uint8Array.from([0x4a, 0x6f, 0x73, 0xe9])), "José");
  assert.equal(decode(Uint8Array.from([0xff, 0xfe, 0x41, 0])), "A");
  assert.throws(() => decode(Uint8Array.from([0x50, 0x4b, 3, 4])), /Excel/);
});

test("columns: Grade is a year or a mark depending on its values", () => {
  const rows = (...values) => values.map((v) => ({ cells: [v] }));
  assert.equal(guessMapping(["Grade"], rows("9", "10", "12th")).gradeLevel, 0);
  assert.equal(guessMapping(["Grade"], rows("9", "88")).grade, 0);
  assert.equal(guessMapping(["Grade"], rows("B+", "A")).grade, 0);
});

test("columns: finds the header under a title row, and asks for what is missing", () => {
  const t = readTable("a.csv", "Lincoln High,,\nStudent ID,Course,Grade %\n1,Art,80");
  assert.deepEqual(t.headers, ["Student ID", "Course", "Grade %"]);
  assert.match(mappingProblems([readTable("a.csv", "Name,Score\nA,80")], SETTINGS)[0], /student ID/);
  const days = [readTable("a.csv", "ID,Absences\n1,4")];
  assert.match(mappingProblems(days, SETTINGS)[0], /school days/);
  assert.deepEqual(mappingProblems(days, { ...SETTINGS, schoolDays: 50 }), []);
});

test("roster: joins files by ID and keeps leading zeros", () => {
  const r = read(["ID,Name,Course,Score\n007,Ana,Art,55\n007,Ana,Math,B+", "ID,Days Absent,Days Enrolled\n007,9,60\n7,0,60"]);
  assert.equal(r.students.length, 2);
  assert.deepEqual(r.students[0].courses.map((c) => c.mark), [55, "B+"]);
  assert.equal(r.students[0].daysAbsent, 9);
  assert.equal(r.students[1].name, "Student 7");
});

test("roster: unreadable values become unknown and are reported, never 0", () => {
  const r = read("ID,Course,Score,Days Absent,Days Enrolled\n1,Art,banana,70,60\n2,Art,INC,x,60\n3,Art,,,\n4,Art,0,0,60\n,Art,90,0,60");
  assert.deepEqual(r.students.map((s) => s.courses[0].mark), [null, null, null, 0]);
  assert.deepEqual(r.students.map((s) => s.daysAbsent), [null, null, null, 0]);
  assert.equal(r.issues.length, 4);
});

test("roster: refuses a 4 point scale, reports repeats and shared IDs", () => {
  assert.throws(() => read("ID,Score\n1,3.2\n2,4.0\n3,2.1"), /4 point/);
  const r = read("ID,Name,Course,Score,Days Absent,Days Enrolled\n1,Ana,Art,50,8,60\n1,Bo,Art,70,2,60");
  assert.equal(r.students[0].courses[0].mark, 70);
  assert.equal(r.students[0].daysAbsent, 8);
  assert.equal(r.issues.length, 3);
});

test("roster: attendance percent, as 0 to 100 or 0 to 1", () => {
  assert.equal(read("ID,Attendance Rate\n1,85%\n2,99").students[0].attendanceRate, 0.85);
  assert.equal(read("ID,Attendance Rate\n1,0.85\n2,1").students[1].attendanceRate, 1);
});

test("scoring: files become levels, plain reasons and a next step", () => {
  const head = "ID,Grade Level,Course,Score,Days Absent,Days Enrolled\n";
  const r = read(head + "1,10,Art,40,12,60\n2,12,Art,90,7,60\n3,9th,Art,90,0,60\n4,9,Art,90,,\n5,11,Art,90,7,60");
  const { scorer, results } = score(r);
  assert.equal(scorer.status, "trial");
  assert.equal(r.settings.schoolDays, 60);
  assert.deepEqual(results.map((x) => x.level), ["strong_signs", "some_signs", "no_signs", "not_enough_data", "strong_signs"]);
  assert.deepEqual(results[0].reasons.map(reasonText).sort(), ["Failing 1 of 1 class: Art (40%)", "Missed 12 of 60 school days (20%)"]);
  assert.equal(missingText(results[2]), "");
  assert.equal(missingText(results[3]), "attendance");
  assert.ok(results.every((x) => nextStep(x).length > 20));
});

test("scoring: every reason the rule set can give has its own wording", () => {
  const values = { courses: [], graded: 1, rate: 0.1, daysAbsent: 1, daysEnrolled: 10, gpa: 1.5, attendanceRate: 0.9 };
  for (const { code } of RULESET.rules) assert.doesNotMatch(reasonText({ code, values }), /Another warning/, code);
});

test("scoring: missing grades are named", () => {
  const { results } = score(read("ID,Course,Score,Days Absent,Days Enrolled\n1,Art,INC,0,60\n1,Math,90,0,60\n2,Art,90,0,60"));
  assert.equal(missingText(results[0]), "grade in Art");
  const joined = score(read(["ID,Course,Score\n1,Art,90", "ID,Days Absent,Days Enrolled\n1,0,60\n2,0,60"]));
  assert.equal(missingText(joined.results[1]), "class grades");
});

test("scoring: school days typed by the counselor fill in when the file has none", () => {
  const { results } = score(read("ID,Absences\n1,12\n2,0", { ...SETTINGS, schoolDays: 60 }));
  assert.deepEqual(results.map((x) => x.level), ["strong_signs", "not_enough_data"]);
});

test("scoring never receives a name", () => {
  assert.ok(!("name" in forScoring({ name: "Ana", studentId: "1" })));
});

test("records: one prediction per student, none added on reopening, corrections kept", () => {
  const records = [];
  const csv = (mark) => `ID,Name,Course,Score,Days Absent,Days Enrolled\n1,Ana,Art,${mark},0,60\n2,Bo,Art,95,0,60`;
  const add = (roster) => log.addPredictions(records, roster, score(roster));
  add(read(csv(40)));
  add(read(csv(40)));
  assert.equal(records.length, 2);
  assert.equal(records[1].output.flagged, false);
  assert.equal(records[1].shownOn, null);
  add(read(csv(45)));
  add(read(csv(45)));
  assert.equal(records.length, 3);
  assert.equal(records[2].supersedes, records[0].id);
  add(read(csv(40)));
  assert.equal(records.length, 4);
  assert.ok(!JSON.stringify(records).includes("Ana"));
});

test("records: help already active is true, false or unknown", () => {
  const help = (studentId, kind, status) => ({ studentId, term: "Fall", startedOn: "2026-11-01", kind, status, note: "" });
  const records = [];
  log.addHelp(records, help("1", "tutoring", "started"));
  log.addHelp(records, help("2", "none", "completed"));
  log.addHelp(records, help("3", "tutoring", "planned"));
  const roster = read("ID,Course,Score\n1,Art,40\n2,Art,40\n3,Art,40");
  log.addPredictions(records, roster, score(roster));
  assert.deepEqual(records.slice(3).map((r) => r.helpAlreadyActive), [true, false, null]);
});

test("records: a work file survives saving and opening, and damaged ones are refused", () => {
  const roster = read("ID,Name,Course,Score\n1,Ana,Art,40");
  const records = [];
  const who = { studentId: "1", term: "Fall" };
  log.addPredictions(records, roster, score(roster));
  log.addHelp(records, { ...who, startedOn: "2026-12-02", kind: "talked", status: "completed", note: "ok" });
  log.addReview(records, { ...who, verdict: "agree" });
  for (const result of ["failed_any", "passed_all"]) log.addOutcome(records, { ...who, termEnds: "", result, coursesFailed: null, coursesTaken: null });
  const saved = log.toWorkFile({ roster, records, sample: false });
  assert.deepEqual(log.fromWorkFile(saved), { roster, records, sample: false });
  assert.equal(log.outcomeFor(records, "1", "Fall").result, "passed_all");
  assert.equal(records.at(-1).supersedes, records.at(-2).id);

  assert.throws(() => log.fromWorkFile("{"), /damaged/);
  assert.throws(() => log.fromWorkFile("null"), /not a work file/);
  assert.throws(() => log.fromWorkFile(saved.replace('"formatVersion":1', '"formatVersion":2')), /different version/);
  assert.throws(() => log.fromWorkFile(saved.replace('"talked"', '"constructor"')), /damaged/);
  assert.throws(() => log.fromWorkFile(saved.replace('"name":"Ana"', '"name":{}')), /damaged/);
});

test("sample: made-up files match the generator and cover every level", () => {
  const files = sampleFiles();
  for (const f of files) assert.equal(readFileSync(new URL(`../samples/${f.name}`, import.meta.url), "utf8"), f.text);
  const levels = score(read(files.map((f) => f.text))).results.map((r) => r.level);
  assert.deepEqual([...new Set(levels)].sort(), ["no_signs", "not_enough_data", "some_signs", "strong_signs"]);
});

test("privacy: the page may not contact a server, and no code tries to", () => {
  const html = readFileSync(new URL("../index.html", import.meta.url), "utf8");
  for (const rule of ["default-src 'none'", "connect-src 'none'", "form-action 'none'", "script-src 'self';"]) assert.ok(html.includes(rule), rule);
  const folder = new URL("../js/", import.meta.url);
  for (const f of readdirSync(folder)) {
    assert.doesNotMatch(readFileSync(new URL(f, folder), "utf8"), /fetch\(|XMLHttpRequest|WebSocket|sendBeacon|innerHTML|localStorage|sessionStorage|indexedDB|https?:/, f);
  }
});
