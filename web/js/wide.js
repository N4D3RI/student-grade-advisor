// Files with one row for each student and a column for each class, such as "Algebra 1" and "English 9".
// They are turned into a row for each class, so that the rest of the website reads them like any other.

import { FAILED, NOT_GRADED, cell, isCode, isGrade, isLetter, isPercent, plain } from "./cells.js";
import { periodOf } from "./schoolyear.js";

const GRADE_WORDS = "current|grades?|marks?|percent|percentage|pct|scores?|avg|average|letter";
// Numbers and codes about a student that are not the grade of a class.
const NOT_A_CLASS = /\b(rank|(?<!\d )credits?|hours|days|percentile|room|homeroom|number|no|id|count|points|minutes|date|(?<!\d(st|nd|rd|th) )year|status|code|level|zip|phone|bus|locker|tardies|tardy|absences?|absent|referrals|age|(?<!of )gender|sex|race|ethnicity|lunch|meals?|frl|gpa|attendance|visits|house|team|track|cohort)$/;
const TOTAL = /^(overall|total|cumulative|cum|weighted|unweighted|term|year|semester|quarter|final)?$/;

const without = (words, text) => text.replace(new RegExp(`\\b(${words})\\b`, "g"), " ").replace(/\s+/g, " ").trim();
// "Course 1" and "Grade 1" have the same stem, and so do "Per 2 Class Name" and "Per 2 Grade".
const stem = (header) => without(`${GRADE_WORDS}|(course|class|subject|section)( (name|title|description))?|name|title`, plain(header).replace(/([a-z])(\d)/g, "$1 $2"));
const namesClasses = (header) => /\b(course|class|subject|section)\b/.test(plain(header).replace(/([a-z])(\d)/g, "$1 $2"));

// "Algebra 1 Grade (%)" is Algebra 1.
function className(header) {
  let name = header.replace(/_/g, " ").trim();
  for (let before = ""; before !== name; ) {
    before = name;
    name = name.replace(new RegExp(`[\\s_:,([–-]*(%|\\b(${GRADE_WORDS}))[\\s)\\]]*$`, "i"), "");
  }
  return /[a-z]/i.test(name) ? name : header.replace(/_/g, " ").trim();
}

// Splits "Algebra 1 Q2" and "Q2 Algebra 1" into the class and the grading period.
function splitPeriod(name) {
  const words = [...name.matchAll(/[^\s:,()–-]+/g)];
  for (const k of [3, 2, 1]) {
    if (words.length <= k) continue;
    const [last, first] = [words.at(-k).index, words[k - 1].index + words[k - 1][0].length];
    const ends = [
      { name: name.slice(0, last).replace(/[\s:,(–-]+$/, ""), period: words.slice(-k) },
      { name: name.slice(first).replace(/^[\s:,)–-]+/, ""), period: words.slice(0, k) },
    ];
    for (const end of ends) {
      const period = end.period.join(" ");
      const found = /[a-z]/i.test(end.name) ? periodOf(period) : null;
      if (found && (found.n || /final|year|exam|midterm/i.test(period))) return { name: end.name, period };
    }
  }
  return { name, period: "" };
}

// The column with the class names that go with a column of grades, or -1. Such as "Course 1" for "Grade 1".
const namesFor = (headers, i) => headers.findIndex((h, k) => k !== i && namesClasses(h) && stem(h) !== "" && stem(h) === stem(headers[i]) && !new RegExp(`\\b(${GRADE_WORDS})\\b`).test(plain(h)));

// What the values in a column are: "percent", "share" or "letter" when they look like the grades of a
// class, "maybe" when they are too few or too low to say so alone, or null.
function kindOf(values) {
  const graded = values.filter(isGrade);
  if (!graded.length || values.filter((v) => isGrade(v) || isCode(v)).length < 0.8 * values.length) return null;
  const numbers = graded.filter(isPercent).map(parseFloat).filter((n) => n > 0).sort((a, b) => a - b);
  const letters = new Set(graded.filter(isLetter).map((v) => v[0].toUpperCase()).filter((v) => v <= "D"));
  if (numbers.length < graded.filter(isLetter).length) return letters.size >= (values.length < 10 ? 1 : 2) ? "letter" : "maybe";
  const middle = numbers[Math.floor(numbers.length / 2)] ?? 0;
  if (middle >= 40 && middle <= 101) return "percent";
  if (numbers.at(-1) <= 1 && numbers.some((n) => n % 1)) return "share";
  return numbers.at(-1) <= 1 || (middle >= 20 && middle <= 101 && numbers.length < 5) ? "maybe" : null;
}

// The columns that could each hold the grades of a class. The counselor can change them.
export function classColumns({ headers, rows, mapping }) {
  const used = new Set(Object.values(mapping));
  const kinds = headers.map((header, i) => {
    const name = plain(header);
    const named = namesFor(headers, i) >= 0;
    if (used.has(i) || NOT_A_CLASS.test(name) || periodOf(header) || (TOTAL.test(without(GRADE_WORDS, name)) && !named)) return null;
    const values = rows.map((r) => cell(r, i)).filter(Boolean);
    return named && !values.length ? "maybe" : kindOf(values);
  });
  // Between classes, a column with only a few grades, or only Fs, is a class too.
  const sure = new Set(kinds.filter((kind) => kind && kind !== "maybe"));
  const fits = (i) => rows.every((r) => !isPercent(cell(r, i)) || (parseFloat(cell(r, i)) <= 1 ? sure.has("share") : sure.has("percent"))) && (sure.has("letter") || !rows.some((r) => isLetter(cell(r, i))));
  return headers.flatMap((_, i) => (kinds[i] && (kinds[i] !== "maybe" || (sure.size && fits(i))) ? [i] : []));
}

// Whether a file has one row for each student and several class columns, so that it can be read this way
// without asking first.
export function hasClassColumns(table, columns) {
  const { headers, rows, mapping: m } = table;
  if (m.course >= 0 || m.studentId < 0) return false;
  const ids = rows.map((r) => cell(r, m.studentId)).filter(Boolean);
  const enough = columns.length >= 3 || (columns.length === 2 && columns.every((i) => namesFor(headers, i) >= 0));
  return enough && new Set(ids).size >= 0.9 * ids.length;
}

// The grade in a row, when a class has a percent column and a letter column.
const best = (values) => values.find((v) => isPercent(v) && parseFloat(v) > 0) ?? values.find((v) => isLetter(v) || [NOT_GRADED, FAILED].some((codes) => codes.has(v.toUpperCase()))) ?? values[0] ?? "";

// Reads the given columns as one class each. Without columns, the file goes back to how it was opened.
export function useClassColumns(table, columns) {
  const { headers, rows } = table.wide ?? table;
  const mapping = { ...table.mapping };
  if (table.wide) for (const key of ["course", "grade", "period"]) if (mapping[key] >= headers.length) mapping[key] = -1;
  delete table.wide;
  Object.assign(table, { headers, rows, mapping, periods: null, notes: [] });
  if (!columns) return;

  const split = columns.map((i) => ({ i, names: namesFor(headers, i), ...splitPeriod(className(headers[i])) }));
  // "Algebra 1 S1" can also be the name of a class. It takes two periods of one class to tell.
  const periodsOf = Map.groupBy(split.filter((c) => c.period), (c) => c.name);
  const byPeriod = mapping.period < 0 && [...periodsOf.values()].some((all) => new Set(all.map((c) => c.period.toLowerCase())).size > 1);
  const classes = [...Map.groupBy(split, (c) => (c.names >= 0 ? `names ${c.names}` : byPeriod ? `${c.name} ${c.period}` : className(headers[c.i]))).values()].map((all) => ({
    name: byPeriod ? all[0].name : className(headers[all[0].i]),
    period: byPeriod ? all[0].period : "",
    names: all[0].names,
    from: all.map((c) => c.i),
  }));

  // Some systems write 0 for a class that a student does not take.
  for (const c of classes) {
    const values = rows.map((r) => best(c.from.map((i) => cell(r, i)).filter(Boolean))).filter(Boolean);
    const zeros = values.filter((v) => parseFloat(v) === 0).length;
    c.skipZeros = c.names < 0 && values.length >= 5 && zeros > values.length / 2;
    if (c.skipZeros) table.notes.push(`${c.name}: ${zeros} of ${values.length} students have a 0, so those were read as not taking the class.`);
  }
  const long = rows.flatMap((row) => {
    const taken = classes.flatMap((c) => {
      const grade = best(c.from.map((i) => cell(row, i)).filter(Boolean));
      const name = c.names >= 0 ? cell(row, c.names) : c.name;
      if ((!grade && (c.names < 0 || !name)) || (c.skipZeros && parseFloat(grade) === 0)) return [];
      return [{ line: row.line, cells: [...headers.map((_, i) => row.cells[i] ?? ""), name || c.name, grade, c.period] }];
    });
    // A student without any grade still belongs on the list.
    return taken.length ? taken : [{ ...row, noClass: true }];
  });
  table.wide = { headers, rows, columns };
  Object.assign(table, { headers: [...headers, "Class", "Class grade", "Grading period"], rows: long });
  for (const key of Object.keys(mapping)) if (key.startsWith("earlierGrade")) mapping[key] = -1;
  Object.assign(mapping, { course: headers.length, grade: headers.length + 1 }, byPeriod && { period: headers.length + 2 });
}
