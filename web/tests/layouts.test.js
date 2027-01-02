import assert from "node:assert/strict";
import test from "node:test";

import { gpaText, reasonText } from "../js/advice.js";
import { failCodesIn, mappingProblems, readTable, readTables, usePeriods } from "../js/columns.js";
import { codesIn, countDays, dateReader, guessStart, newestDate, schoolDaysIn } from "../js/days.js";
import { absenceRate, buildRoster } from "../js/roster.js";
import { useClassColumns } from "../js/wide.js";
import { RULESET } from "../scoring/rules.js";
import { scoreAll } from "../scoring/score.js";

const SETTINGS = { term: "Fall", termStarts: "", termEnds: "", recordsDate: "2026-11-06", passingMark: 60, schoolDays: null };
const read = (csvs, more = {}) => {
  const tables = [].concat(csvs).map((text, i) => readTable(`f${i}.csv`, text));
  for (const t of tables) usePeriods(t, { date: SETTINGS.recordsDate });
  return buildRoster(tables, { ...SETTINGS, ...more });
};
const marks = (roster) => roster.students.map((s) => Object.fromEntries(s.courses.map((c) => [c.name, c.earlier ? [c.mark, ...c.earlier] : c.mark])));

test("columns: the names that school systems use are matched", () => {
  const files = {
    '[1]Student_Number,LastFirst,Grade_Level,Course_Name,Section_Number,Percent,Grade,[teachers]LastFirst\n1,"Lee, Ann",9,Art,3,84,B,Ng': { studentId: 0, name: 1, gradeLevel: 2, course: 3, grade: 5 },
    "student.studentNumber,student.lastName,student.grade,courseSection.courseName,grading.score,grading.percent\n1,Lee,09,Art,B,84": { studentId: 0, lastName: 1, gradeLevel: 2, course: 3, grade: 5 },
    "Student Number,Absent Days,Membership Days,Attendance %\n1,3,45,93.3": { studentId: 0, daysAbsent: 1, daysEnrolled: 2, attendanceRate: 3 },
    "Other ID,Full Name (Last First),Gr Lvl,Course Short Description,Class Period,Current %\n1,Lee Ann,9,Art,3,84": { studentId: 0, name: 1, gradeLevel: 2, course: 3, grade: 5 },
    "student name,student id,student sis,course,course id,section,section id,current score,final score\nAnn,55,1,Art,7,P3,8,84,60": { studentId: 2, name: 0, course: 3, grade: 7 },
    "Name,ID #,Gr.,GPA (Cumulative),# of Absences,Days Possible,Counselor Name\nAnn,1,9,3.1,3,45,Park": { name: 0, studentId: 1, gradeLevel: 2, gpa: 3, daysAbsent: 4, daysEnrolled: 5 },
    "Student ID,Absence Rate,% Absent\n1,6.7,6.7": { studentId: 0 },
    "studentid,coursename,currentgrade\n1,Art,84": { studentId: 0, course: 1, grade: 2 },
  };
  for (const [text, want] of Object.entries(files)) {
    const found = Object.entries(readTable("a.csv", text).mapping).filter(([, i]) => i >= 0);
    assert.deepEqual(Object.fromEntries(found), want, text.split("\n")[0]);
  }
});

test("roster: a name written two ways is one person, and a line with a total is no student", () => {
  const r = read(["ID,Name,Course,Score\n1,\"Lee, Ann\",Art,70\n2,\"Ng, Bo\",Art,80\nTotal rows: 2", "ID,Name,Days Absent,Days Enrolled\n1,Ann Marie LEE,3,45\n2,Cy Park,1,45"]);
  assert.equal(r.students.length, 2);
  assert.deepEqual(r.issues, ["f1.csv, line 3: student ID 2 is used for both Ng, Bo and Cy Park. Check the file."]);
});

test("wide: a column for each class reads like a row for each class", () => {
  const r = read("Student ID,Name,Grade,Homeroom,Algebra 1,English 9,Art,Average,Days Absent,Days Enrolled\n1,Ann,9,101,84,72,,78,3,45\n2,Bo,10,102,,55,61,58,0,45\n3,Cy,9,103,,,,,9,45");
  assert.deepEqual(marks(r), [{ "Algebra 1": 84, "English 9": 72 }, { "English 9": 55, Art: 61 }, {}]);
  assert.deepEqual(r.students.map((s) => [s.gradeLevel, s.daysAbsent]), [[9, 3], [10, 0], [9, 9]]);
  // Percent and letter beside each other, a period in each name, class names in columns of their own, only Fs.
  assert.deepEqual(marks(read("ID,Art %,Art Letter,PE %,PE Letter,Band %,Band Letter\n1,84,B,,C,51,F\n2,0,D,81,B,,")), [{ Art: 84, PE: "C", Band: 51 }, { Art: "D", PE: 81 }]);
  assert.deepEqual(marks(read("ID,Art (Honors) Q1,Art (Honors) Q2,PE Q1,PE Q2\n1,84,70,90,88\n2,71,66,55,")), [{ "Art (Honors)": [70, 84], PE: [88, 90] }, { "Art (Honors)": [66, 71], PE: [null, 55] }]);
  assert.deepEqual(marks(read("ID,Course 1,Grade 1,Teacher 1,Course 2,Grade 2,Teacher 2\n1,PE,84,Ng,Art,55,Lee\n2,Art,71,Lee,PE,,Ng")), [{ PE: 84, Art: 55 }, { Art: 71, PE: null }]);
  assert.deepEqual(marks(read("ID,Sex,Art,PE,Band,Latin\n1,F,A,B,C,F\n2,M,B,C,A,F")), [{ Art: "A", PE: "B", Band: "C", Latin: "F" }, { Art: "B", PE: "C", Band: "A", Latin: "F" }]);
});

test("wide: other numbers about a student are not classes, and the counselor can choose", () => {
  const tests = readTable("a.csv", "ID,Math Percentile,Reading Percentile,Age,Credits,Class Rank\n1,55,66,15,60,45\n2,71,66,14,50,80");
  assert.equal(tests.wide, undefined);
  assert.equal(readTable("a.csv", "ID,Subject,Score,Quiz 1,Quiz 2,Quiz 3\n1,Art,70,80,90,85").wide, undefined, "it has a class column");
  const text = "ID,Name,Art,PE,Band\n1,Ann,84,72,90\n2,Bo,65,70,55";
  const t = readTable("a.csv", text);
  const before = JSON.stringify(readTable("a.csv", text));
  useClassColumns(t, [2, 4]);
  assert.deepEqual(marks(buildRoster([t], SETTINGS)), [{ Art: 84, Band: 90 }, { Art: 65, Band: 55 }]);
  useClassColumns(t, []);
  assert.match(mappingProblems([t], SETTINGS)[0], /tick the columns/);
  useClassColumns(t, null);
  assert.deepEqual([t.headers, t.rows.length, t.mapping.course, t.mapping.grade], [["ID", "Name", "Art", "PE", "Band"], 2, -1, -1]);
  useClassColumns(t, [2, 3, 4]);
  assert.equal(JSON.stringify(t.rows), JSON.stringify(JSON.parse(before).rows));
  // Some systems write 0 for a class a student does not take.
  const zeros = read(`ID,Art,PE,Band\n${[1, 2, 3, 4, 5, 6].map((i) => `${i},${i < 3 ? 70 : 0},${i > 2 ? 80 : 0},${60 + i}`).join("\n")}`);
  assert.deepEqual([marks(zeros)[0], marks(zeros)[5]], [{ Art: 70, PE: 0, Band: 61 }, { PE: 80, Band: 66 }]);
  assert.match(zeros.issues[0], /Art: 4 of 6 students have a 0, so those were read as not taking the class/);
});

test("daily attendance: dates in the ways that files write them", () => {
  const same = ["9/14/2026", "09/14/26", "2026-09-14", "20260914", "2026-09-14T00:00:00", "9/14/2026 12:00:00 AM", "14-Sep-26", "Sep 14, 2026", "Monday, September 14, 2026", "Mon 9/14/2026"];
  assert.deepEqual(same.map(dateReader(same)), same.map(() => "2026-09-14"));
  assert.deepEqual(["14/9/2026", "3/10/2026"].map(dateReader(["14/9/2026", "3/10/2026"])), ["2026-09-14", "2026-10-03"], "the day comes first");
  assert.deepEqual(["", "Period 3", "13/45/2026", "2026"].map(dateReader([])), [null, null, null, null]);
});

test("daily attendance: absences are counted, by code and by the share of the day", () => {
  const grades = "ID,Grade Level,Course,Score\n1,9,Art,70\n2,9,Art,80\n3,9,Art,90\n4,12,Art,60";
  const day = (id, date, code, periods = [1, 2, 3, 4, 5, 6]) => periods.map((p) => `${id},${date},${p},${code}`);
  const rows = [...day(1, "9/14/2026", "UNX"), ...day(1, "9/15/2026", "EXC"), ...day(1, "9/16/2026", "UNX", [1, 2, 3]), ...day(2, "9/15/2026", "TDY", [1]), ...day(2, "9/16/2026", "FT")];
  const file = ["ID,Att_Date,Period,Att_Code", ...rows].join("\n");
  const r = read([grades, file], { schoolDays: 20 });
  assert.deepEqual(r.students.map((s) => s.daysAbsent), [2.5, 0, 0, null], "nobody in grade 12 is in the list");
  assert.match(r.issues[0], /lists absences only. 1 student is not in it, so that student was counted as never absent/);
  assert.deepEqual(codesIn(readTable("a.csv", file)).map((c) => [c.code, c.rows, c.counts]), [["UNX", 9, true], ["EXC", 6, true], ["FT", 6, false], ["TDY", 1, false]]);
  assert.deepEqual(read([grades, file], { schoolDays: 20, absentCodes: { EXC: false, FT: true } }).students.map((s) => s.daysAbsent), [1.5, 1, 0, null]);
  // Every student on every day, once as words and once as 0 and 1.
  const days = ["2026-09-14", "2026-09-15", "2026-09-16", "2026-09-17"];
  const every = (word) => ["ID,Date,Attendance", ...days.flatMap((d, i) => [`1,${d},${word(i < 1)}`, `2,${d},${word(false)}`])].join("\n");
  for (const word of [(away) => (away ? "Absent" : "Present"), (away) => (away ? "1" : "0"), (away) => (away ? "Y" : "N")]) {
    assert.deepEqual(read(every(word).replace("Attendance", word(true) === "Absent" ? "Attendance" : "Absent")).students.map((s) => [s.daysAbsent, s.daysEnrolled]), [[1, 4], [0, 4]], word(true));
  }
  // A date beside grades or totals is not the date of an absence.
  for (const text of ["ID,Date,Course,Score\n1,9/14/2026,Art,70", "ID,Date,Days Absent,Days Enrolled\n1,9/14/2026,1,20"]) assert.equal(readTable("a.csv", text).mapping.absenceDate, -1);
});

test("daily attendance: absences from before the semester are left out, and school days are estimated", () => {
  const dates = ["2026-04-02", "2026-08-24", "2026-08-25", "2026-08-26", "2026-08-27"];
  const t = readTable("a.csv", ["ID,Date", ...dates.flatMap((d) => [1, 2, 3, 4, 5, 6].map((i) => `${i},${d}`))].join("\n"));
  const settings = { ...SETTINGS, recordsDate: "2026-08-28", termStarts: guessStart([t], { recordsDate: "2026-08-28" }) };
  assert.deepEqual([settings.termStarts, newestDate([t], "2026-12-31"), newestDate([t], "2026-08-25")], ["2026-08-24", "2026-08-27", "2026-08-25"]);
  assert.equal(countDays(t, settings, (row) => row.cells[0]).days.get("1").missed, 4);
  assert.deepEqual([schoolDaysIn([t], settings), schoolDaysIn([t], { ...settings, recordsDate: "2026-08-25" })], [4, 2]);
  const few = readTable("a.csv", "ID,Date\n1,2026-08-24\n2,2026-08-26\n1,2026-08-28");
  assert.equal(schoolDaysIn([few], settings), 5, "with a few students, some days have no absences");
  const spring = readTable("a.csv", "ID,Date\n1,2026-10-05\n1,2027-02-02");
  assert.equal(guessStart([spring], { recordsDate: "2027-03-01" }), "2027-01-20");
});

// ---- Made-up schools in random layouts. Whatever the layout, every student has to come out right.

const HEADERS = {
  id: ["Student ID", "Student_Number", "ID", "SIS Number", "student.studentNumber", "Perm ID"],
  level: ["Grade Level", "Grade", "Gr Lvl", "student.grade"],
  course: ["Course", "Course Name", "Class", "Course_Title", "courseSection.courseName"],
  percent: ["Current Grade", "Percent", "Current %", "Score", "Mark"],
  absent: ["Days Absent", "Total Absences", "# of Absences"],
  enrolled: ["Days Enrolled", "Membership Days", "Days Possible"],
  date: ["Date", "Att_Date", "Absence Date"],
  code: ["Code", "Att_Code", "Attendance Code"],
};
const CLASSES = ["Algebra 1", "Biology", "English 9", "US History", "Spanish 2", "Art", "PE", "AP Physics C: Mechanics", "Band"];

function writeSchool(seed) {
  let s = (seed * 48271) % 2147483647;
  const random = () => (s = (s * 48271) % 2147483647) / 2147483647;
  const pick = (list) => list[Math.floor(random() * list.length)];
  const days = Array.from({ length: 30 }, (_, i) => new Date(Date.parse("2026-08-24T12:00Z") + (Math.floor(i / 5) * 7 + (i % 5)) * 864e5).toISOString().slice(0, 10));
  const [zeros, style, layout, attendance] = [random() < 0.3, pick(["84.5", "84.5%", "0.845"]), pick(["rows", "columns", "pairs", "quarters"]), pick(["same", "totals", "list"])];
  const students = Array.from({ length: 40 }, (_, i) => ({
    id: zeros ? String(300 + i * 7).padStart(6, "0") : String(5000 + i),
    level: 9 + (i % 4),
    absent: Math.floor(random() ** 2 * 12),
    courses: [...CLASSES].sort(() => random() - 0.5).slice(0, 5).map((name) => ({ name, mark: Math.round(400 + random() * 599) / 10, before: Math.round(400 + random() * 599) / 10 })),
  }));
  const show = (mark) => (style === "84.5" ? String(mark) : style === "84.5%" ? `${mark}%` : String(Math.round(mark * 10) / 1000));
  const about = (x) => ({ id: x.id, level: String(x.level), ...(attendance === "same" && { absent: String(x.absent), enrolled: "30" }) });
  const grades = {
    rows: () => students.flatMap((x) => x.courses.map((c) => ({ ...about(x), course: c.name, percent: show(c.mark) }))),
    columns: () => students.map((x) => ({ ...about(x), ...Object.fromEntries(CLASSES.map((c) => [`=${c}`, ""])), ...Object.fromEntries(x.courses.map((c) => [`=${c.name}`, show(c.mark)])) })),
    pairs: () => students.map((x) => ({ ...about(x), ...Object.assign({}, ...x.courses.map((c, i) => ({ [`=Course ${i + 1}`]: c.name, [`=Grade ${i + 1}`]: show(c.mark) }))) })),
    quarters: () => students.flatMap((x) => x.courses.map((c) => ({ ...about(x), course: c.name, "=Q1": show(c.before), "=Q2": show(c.mark) }))),
  }[layout]();
  const short = (id) => id.replace(/^0+/, ""); // as Excel saves it
  const files = [grades];
  if (attendance === "totals") files.push(students.map((x) => ({ id: short(x.id), absent: String(x.absent), enrolled: "30" })));
  if (attendance === "list") files.push(students.flatMap((x) => [...days].sort(() => random() - 0.5).slice(0, x.absent + 1).map((d, i) => ({ id: short(x.id), date: d, code: i < x.absent ? pick(["UNX", "EXC"]) : "TDY" }))));
  const texts = files.map((rows) => {
    const extra = { "=Teacher": "Ng", "=Section_Number": "3", "=Gender": "F", "=Zip": "60614" };
    const keys = [...Object.keys(rows[0]), ...Object.keys(extra).filter(() => random() < 0.3)];
    if (random() < 0.3 && layout !== "pairs") keys.sort(() => random() - 0.5);
    const header = keys.map((k) => (k.startsWith("=") ? k.slice(1) : pick(HEADERS[k])));
    const title = random() < 0.3 ? "Lincoln High School\nReport run 11/06/2026\n" : "";
    return `${title}${header.join("\t")}\n${rows.map((r) => keys.map((k) => r[k] ?? extra[k] ?? "").join("\t")).join("\n")}`;
  });
  return { students, texts, layout, what: `${seed}: ${layout}, ${attendance}, ${style}, ${zeros ? "zeros" : ""}` };
}

test("made-up schools in random layouts are read right, every student and class", () => {
  for (let seed = 1; seed <= 120; seed++) {
    const { students, texts, layout, what } = writeSchool(seed);
    const tables = texts.flatMap((text, i) => readTables({ name: `f${i}.csv`, text }));
    const settings = { ...SETTINGS, recordsDate: "2026-10-02", termStarts: "2026-08-24" };
    for (const t of tables) usePeriods(t, { date: settings.recordsDate });
    assert.deepEqual(mappingProblems(tables, settings), [], what);
    const roster = buildRoster(tables, settings);
    assert.equal(roster.students.length, students.length, what);
    for (const x of students) {
      const got = roster.students.find((y) => y.shownId === x.id);
      const plain = (list, value) => Object.fromEntries(list.map((c) => [c.name, value(c)]).sort());
      assert.deepEqual(plain(got.courses, (c) => c.mark), plain(x.courses, (c) => c.mark), what);
      if (layout === "quarters") assert.deepEqual(plain(got.courses, (c) => c.earlier[0]), plain(x.courses, (c) => c.before), what);
      assert.equal(got.gradeLevel, x.level, what);
      assert.ok(Math.abs(absenceRate(got, roster.settings.schoolDays) - x.absent / 30) < 0.02, `${what}, ${absenceRate(got, roster.settings.schoolDays)} for ${x.absent} of 30`);
    }
  }
});

test("grade codes: some mean a failed class, and the counselor can say otherwise", () => {
  const text = "ID,Course,Grade\n1,Algebra,NP\n1,Art,wf\n2,Algebra,NM\n2,Art,WP\n2,PE,S\n3,Algebra,MO\n3,Art,NC\n3,PE,71\n4,Algebra,F\n4,Art,B+";
  const table = readTable("a.csv", text);
  assert.deepEqual(failCodesIn(table), [{ code: "NP", rows: 1, fails: true }, { code: "WF", rows: 1, fails: true }, { code: "MO", rows: 1, fails: false }, { code: "NC", rows: 1, fails: true }]);
  const usual = read(text);
  assert.deepEqual(marks(usual), [{ Algebra: "F", Art: "F" }, { Algebra: null }, { Algebra: null, Art: "F", PE: 71 }, { Algebra: "F", Art: "B+" }]);
  assert.deepEqual(usual.issues, ["f0.csv: NP, WF, NC were read as failing, in 3 grades.", 'f0.csv, line 7: class grade "MO" could not be read.']);
  const chosen = read(text, { failCodes: { NP: true, WF: true, NC: false, MO: true } });
  assert.deepEqual(marks(chosen)[2], { Algebra: "F", Art: null, PE: 71 });
  assert.deepEqual(chosen.issues, ["f0.csv: NP, WF, MO were read as failing, in 3 grades."], "what the counselor decided is no surprise");
  // Beside a percent that nobody entered, in a column for each class, and for last semester.
  assert.deepEqual(marks(read("ID,Course,Percent,Grade\n1,Art,0,NP\n1,PE,0,P\n1,Band,80,B\n2,Art,90,A")), [{ Art: "F", Band: 80 }, { Art: 90 }]);
  assert.deepEqual(marks(read("ID,Art,PE,Band\n1,NP,72,90\n2,65,70,NC\n3,80,U,85")), [{ Art: "F", PE: 72, Band: 90 }, { Art: 65, PE: 70, Band: "F" }, { Art: 80, PE: "F", Band: 85 }]);
  assert.deepEqual(read("ID,Course,Current Grade,Last Semester Grade\n1,Art,70,NC\n2,Art,80,B").students.map((s) => s.prior.courses[0].mark), ["F", "B"]);
  // A column of something else is no list of codes.
  const names = readTable("a.csv", ["ID,Course,Grade", ...Array.from({ length: 30 }, (_, i) => `${i},Art,Teacher ${i}`)].join("\n"));
  assert.deepEqual(failCodesIn(names), []);
});

test("a GPA out of 100 is read, and reads the same on the page", () => {
  const r = read("ID,Course,Score,Cumulative Average\n1,Art,80,91.5\n2,Art,80,62%\n3,Art,80,48\n4,Art,80,0\n5,Art,80,");
  assert.deepEqual(r.students.map((s) => s.prior.gpa), [3.65, 0.7, 0, null, null]);
  assert.equal(r.settings.gpaOutOf100, true);
  assert.deepEqual(r.issues, []);
  assert.deepEqual(r.students.slice(0, 3).map((s) => gpaText(s.prior.gpa, true)), ["91.5", "62", "55 or lower"]);
  assert.equal(reasonText({ code: "low_start", values: { gpa: 1.35 } }, "semester", true), "Before this semester: 68.5 GPA");
  assert.equal(reasonText({ code: "low_start", values: { gpa: 2.3, attendanceRate: 0.9, fromMiddleSchool: true } }), "In middle school: 2.3 GPA and 90% attendance");
  assert.equal(read("ID,Course,Score,GPA\n1,Art,80,3.1").settings.gpaOutOf100, undefined);
  // It stands for the same as the percent the scoring takes a 4 point GPA for.
  const first = (gpa) => scoreAll([{ studentId: "1", gradeLevel: 10, courses: [{ name: "Art", mark: null }], prior: { gpa } }], { schoolDaysElapsed: 1, termDays: 90, passingPercent: 60, listLength: 10 }, RULESET).results[0].score;
  assert.equal(first(read("ID,Course,Score,GPA\n1,Art,,75").students[0].prior.gpa), first(2));
});

test("a GPA of 0 for most of a grade level means there is none yet", () => {
  const rows = Array.from({ length: 16 }, (_, i) => `${i + 1},${i < 8 ? 9 : 10},Art,80,${i < 7 ? 0 : i === 8 ? 0 : 2.5}`);
  const r = read(["ID,Grade Level,Course,Score,GPA", ...rows].join("\n"));
  assert.deepEqual([r.students.slice(0, 8).map((s) => s.prior.gpa), r.students[8].prior.gpa], [[...Array(7).fill(null), 2.5], 0]);
  assert.deepEqual(r.issues, ["7 of 8 students in grade 9 have a GPA of 0, so those were read as having none yet."]);
});
