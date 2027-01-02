import assert from "node:assert/strict";
import test from "node:test";

import { missingWorkLine, missingWorkText, nextStep } from "../js/advice.js";
import { mappingProblems, readTable, usePeriods } from "../js/columns.js";
import { familyMessage } from "../js/family.js";
import { missingRows } from "../js/missing.js";
import { fromWorkFile, toWorkFile } from "../js/records.js";
import { buildRoster, forScoring } from "../js/roster.js";

const SETTINGS = { term: "Spring 2027", termStarts: "", termEnds: "", recordsDate: "2027-02-20", passingMark: 60, schoolDays: 20, wholeYear: false, begun: "2027-01-20" };
const GRADES = "Student ID,Student Name,Course,Grade\n1,Ann Lee,Algebra,51\n1,Ann Lee,English,82\n2,Bo Ray,Algebra,90";

function read(...csvs) {
  const tables = csvs.map((text, i) => readTable(`f${i}.csv`, text));
  for (const t of tables) usePeriods(t, { date: SETTINGS.recordsDate, begun: SETTINGS.begun });
  return { tables, ...buildRoster(tables, SETTINGS) };
}
const csv = (columns, ...rows) => [columns, ...rows].join("\n");
const workOf = (roster, id) => roster.students.find((s) => s.studentId === id).missingWork;

test("which rows of a list are work that was not handed in", () => {
  const names = (columns, ...rows) => {
    const table = readTable("list.csv", csv(`Student ID,Course,Assignment,${columns}`, ...rows.map((r, i) => `1,Art,W${i},${r}`)));
    return missingRows(table).map((r) => r.cells[2]);
  };
  assert.deepEqual(names("Status", "Missing", "late", "", "Not turned in", "Exempt", "missing (excused)"), ["W0", "W3", "W5"]);
  assert.deepEqual(names("Missing,Late", "Y,", "N,Y", "true,", ","), ["W0", "W2"], "yes and no under a name that says so");
  assert.deepEqual(names("Status", "Late", "Late"), [], "nothing is missing in a list of late work");
  assert.deepEqual(names("Score", "0", "", "0"), ["W0", "W1", "W2"]);
  assert.deepEqual(names("Score", "9", "M", "", "0"), ["W1"], "a word in place of the score");
  assert.deepEqual(names("Score", "9", "", "0"), [], "in a file with every score, a blank can be one not graded yet");
  assert.deepEqual(names("Points Possible", "10", "20"), ["W0", "W1"]);
});

test("a list of missing assignments never changes grades, absences or who is on the list", () => {
  const before = read(GRADES);
  for (const list of [
    csv("Student ID,Course,Assignment,Score,Due Date", "1,Algebra,Quiz 2,0,02/12/2027"),
    csv("Student ID,Date,Assignment Type,Assignment Name,Notes", "1,02/12/2027,Quiz,Quiz 2,"),
    csv("Student Name,Student ID,Course Name,Assignment Name,Points Possible,Due Date", "Ann Lee,1,Algebra,Quiz 2,20,2027-02-12"),
    csv("Student ID,Course,Missing Assignments", "1,Algebra,1", "2,Algebra,0"),
  ]) {
    const roster = read(GRADES, list);
    assert.deepEqual(roster.students.map(forScoring), before.students.map(forScoring), list);
    assert.deepEqual([roster.has, roster.issues], [before.has, before.issues], list);
    assert.deepEqual(roster.students.map((s) => s.missingWork?.[0].count), [1, undefined], list);
  }
  // Beside a grade that is plainly for the class, the file says both.
  const both = read(csv("Student ID,Course,Current Grade,Assignment,Score", "1,Algebra,51,Quiz 2,0", "1,Algebra,51,Quiz 3,0"));
  assert.deepEqual(both.students[0].courses, [{ name: "Algebra", mark: 51 }]);
  assert.equal(workOf(both, "1")[0].count, 2);
});

test("missing work is put together for each class, without what is not due or from before", () => {
  const list = csv("Student ID,Course,Assignment,Due Date", "001,English,Essay,02/12/2027", "001,Algebra,W1,02/01/2027", "001,Algebra,W2,02/02/2027", "001,Algebra,W3,02/03/2027", "001,Algebra,W4,02/04/2027", "001,Algebra,W4,02/04/2027", "001,Algebra,Project,03/15/2027", "001,Algebra,Old,10/15/2026", "7,Art,Sketch,02/12/2027");
  const more = csv("Student ID,Course,Assignment", "2,Art,Sketch");
  const roster = read(GRADES, list, more, csv("Student ID,Missing Assignments", "1,9", "2,9"));
  assert.deepEqual(workOf(roster, "1"), [
    { course: "Algebra", count: 4, newest: [{ name: "W4", due: "2027-02-04" }, { name: "W3", due: "2027-02-03" }, { name: "W2", due: "2027-02-02" }] },
    { course: "English", count: 1, newest: [{ name: "Essay", due: "2027-02-12" }] },
  ]);
  assert.deepEqual(workOf(roster, "2"), [{ course: "Art", count: 1, newest: [{ name: "Sketch", due: null }] }], "a list says more than a number");
  assert.deepEqual(roster.issues, ["1 student with missing assignments is in none of the other files, so that work was left out."]);
  assert.deepEqual(workOf(read(GRADES, csv("Student ID,Missing Assignments", "1,9")), "1"), [{ course: "", count: 9, newest: [] }]);
});

test("a list of missing assignments needs a file with grades beside it", () => {
  const tables = [GRADES, csv("Student ID,Course,Assignment", "1,Algebra,Quiz 2")].map((t, i) => readTable(`f${i}.csv`, t));
  assert.deepEqual(mappingProblems(tables, SETTINGS), []);
  assert.deepEqual(mappingProblems([tables[1]], SETTINGS), ["f1.csv: this only has missing assignments. Open it together with a file of grades."]);
});

test("missing work on the page and in the message for the family", () => {
  const missingWork = [
    { course: "Algebra", count: 4, newest: [{ name: "W4", due: "2027-02-04" }, { name: "W3", due: null }] },
    { course: "English", count: 1, newest: [{ name: "Essay", due: "2027-02-12" }] },
    { course: "", count: 2, newest: [] },
  ];
  assert.equal(missingWorkText(missingWork), "4 in Algebra, 1 in English and 2");
  assert.deepEqual(missingWork.map(missingWorkLine), ["Algebra: 4, the newest are W4 (due Feb 4) and W3", "English: Essay (due Feb 12)", "All classes: 2"]);

  const student = { studentId: "1", name: "Lee, Ann", missingWork };
  const message = (reasons, language, of = student) => familyMessage({ student: of, result: { checkMarks: [], reasons }, recordsDate: "2027-02-20", language });
  const failing = [{ code: "failing_courses", values: { courses: [{ name: "Algebra", mark: 51 }] } }];
  assert.ok(message(failing).includes("Not passing at this time: Algebra (51%)\nAssignments not handed in: Algebra: 4, including W4, W3; English: Essay; 2\n\nThere is still time to raise these grades. Please ask about the assignments above,"));
  assert.ok(message(failing, "es").includes("Tareas y trabajos que no ha entregado: Algebra: 4, por ejemplo W4, W3; English: Essay; 2\n\nTodavía hay tiempo"));
  assert.ok(message([]).includes("\n\nPlease ask about the assignments above,"), "missing work alone is a reason to write");
  assert.equal(message([], "en", { ...student, missingWork: undefined }), null);

  const result = { level: "strong_signs", reasons: [{ code: "failing_courses", strength: "strong", values: {} }] };
  assert.ok(nextStep(result).text.startsWith("Ask the teachers which work is missing. Tell the student and the family this week"));
  assert.ok(nextStep(result, undefined, "semester", true).text.startsWith("Go through the missing work with the student. Tell the family this week"));
  const close = { level: "some_signs", reasons: [{ code: "close_to_failing", strength: "some", values: {} }] };
  assert.deepEqual([false, true].map((shown) => nextStep(close, undefined, "semester", shown).text.slice(0, 35)), ["Ask the teacher what would move the ", "Go through the missing work with th"].map((t) => t.slice(0, 35)));
});

test("missing work is kept in the work file", () => {
  const { tables, ...roster } = read(GRADES, csv("Student ID,Course,Assignment,Due Date", "1,Algebra,Quiz 2,02/12/2027"));
  const text = toWorkFile({ roster, records: [], sample: false, perWeek: 10, learned: null });
  assert.deepEqual(fromWorkFile(text).roster.students[0].missingWork, [{ course: "Algebra", count: 1, newest: [{ name: "Quiz 2", due: "2027-02-12" }] }]);
  for (const bad of ['"missingWork":[{}]', '"missingWork":"x"', '"missingWork":[{"course":"A","count":1,"newest":[{"name":1}]}]']) {
    assert.throws(() => fromWorkFile(text.replace(/"missingWork":\[\{.*?\]\}\]/, bad)), /damaged/, bad);
  }
});
