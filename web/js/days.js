// Attendance files with a row for each absence, or for each student and day, with a date and often a code.
// Counts the school days that each student missed this semester.

import { cell } from "./cells.js";
import { NEW_YEAR, guessSchoolDays, trimesterBegins } from "./schoolyear.js";

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const iso = (y, m, d) => (m >= 1 && m <= 12 && d >= 1 && d <= 31 ? `${y < 100 ? 2000 + Number(y) : y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}` : null);
const NUMBERS = /^(?:[a-z]{3,9},? )?(\d{1,2})[/.-](\d{1,2})[/.-](\d{4}|\d\d)(?!\d)/i;

// Returns a function that turns text such as 9/14/2026, 2026-09-14 or Sep 14, 2026 into 2026-09-14, or null.
// US order, unless a first number above 12 shows that the day comes first.
export function dateReader(values) {
  const dayFirst = values.some((v) => Number(NUMBERS.exec(v)?.[1]) > 12);
  const known = new Map();
  const read = (text) => {
    let m;
    if ((m = /^(\d{4})-?(\d\d)-?(\d\d)(?!\d)/.exec(text))) return iso(m[1], Number(m[2]), Number(m[3]));
    if ((m = NUMBERS.exec(text))) return dayFirst ? iso(m[3], Number(m[2]), Number(m[1])) : iso(m[3], Number(m[1]), Number(m[2]));
    if ((m = /^(?:[a-z]{3,9},? )?(\d{1,2})[ -]([a-z]{3})[a-z]*[ ,-]+(\d{4}|\d\d)(?!\d)/i.exec(text))) return iso(m[3], MONTHS.indexOf(m[2].toLowerCase()) + 1, Number(m[1]));
    if ((m = /^(?:[a-z]{3,9},? )?([a-z]{3})[a-z]*\.? (\d{1,2}),? (\d{4})/i.exec(text))) return iso(m[3], MONTHS.indexOf(m[1].toLowerCase()) + 1, Number(m[2]));
    return null;
  };
  return (text) => {
    if (!known.has(text)) known.set(text, read(text));
    return known.get(text);
  };
}

// Codes and words for a student who was at school, or away for school.
const AT_SCHOOL = /\b(present|pres|tardy|tardies|late|field trip|activity|athletics|school (related|business|function|sponsored|event)|in school|iss|early (dismissal|release|checkout)|checked (in|out)|check (in|out)|nurse|office|counselor|testing|remote|virtual|online|no school|holiday)\b|^(p|pr|t|td|tdy|tar|tu|te|ut|et|tx|tex|tun|l|lt|la|ft|sa|act|sr|sb|sf|y|0|0\.0+)$|^\W*$/i;
export const looksAbsent = (code) => !AT_SCHOOL.test(code);

export const isDaily = (table) => table.mapping.absenceDate >= 0;

// The codes in a file, the most common first, as [{ code, rows, counts }].
export function codesIn({ headers, rows, mapping: m }, chosen = {}) {
  if (m.absenceCode < 0) return [];
  const found = new Map();
  for (const row of rows) found.set(cell(row, m.absenceCode), (found.get(cell(row, m.absenceCode)) ?? 0) + 1);
  const codes = [...found].sort((a, b) => b[1] - a[1]);
  const yesOrNo = codes.every(([code]) => /^(y|n|yes|no|true|false)?$/i.test(code));
  const yesIsAbsent = !/present/i.test(headers[m.absenceCode]);
  // No code is an absence nobody has explained yet, or a day without one in a file with every day.
  const guess = (code, n) => (code === "" ? n < rows.length / 2 : yesOrNo ? /^[yt]/i.test(code) === yesIsAbsent : looksAbsent(code));
  return codes.map(([code, n]) => ({ code, rows: n, counts: chosen?.[code] ?? guess(code, n) }));
}

const datesIn = ({ rows, mapping: m }) => {
  const values = rows.map((r) => cell(r, m.absenceDate));
  const read = dateReader(values);
  return values.map(read);
};
const between = (date, { termStarts, recordsDate }) => date !== null && date >= (termStarts || "") && date <= (recordsDate || "9");

// The newest date in the files that is not in the future, or null.
export function newestDate(tables, today) {
  const dates = tables.filter(isDaily).flatMap(datesIn).filter((d) => d !== null && d <= today);
  return dates.reduce((newest, d) => (newest === null || d > newest ? d : newest), null);
}

// When the semester, trimester or school year probably began: the first date in the files since mid-July, or
// the usual day for a later semester or trimester in a file that starts before it.
export function guessStart(tables, { recordsDate, wholeYear = false, trimester = null }) {
  if (!recordsDate) return "";
  const [year, day] = [Number(recordsDate.slice(0, 4)), recordsDate.slice(5)];
  const spring = !wholeYear && !trimester && day > "01-25" && day < NEW_YEAR;
  const usual = spring ? `${year}-01-20` : !wholeYear && trimester > 1 ? trimesterBegins(trimester, recordsDate) : null;
  const from = spring ? `${year}-01-01` : (usual ?? `${day < NEW_YEAR ? year - 1 : year}-${NEW_YEAR}`);
  const dates = new Set(tables.filter(isDaily).flatMap(datesIn).filter((d) => d !== null && d <= recordsDate));
  if (usual && [...dates].some((d) => d < from)) return usual;
  return [...dates].filter((d) => d >= from).sort()[0] ?? "";
}

// The school days so far, going by the files, or null. At a school of some size somebody is absent every
// day, so it is the number of different days in them. With few students, some days have nobody.
export function schoolDaysIn(tables, settings) {
  const dates = new Set();
  const absences = new Set();
  for (const table of tables.filter(isDaily)) {
    datesIn(table).forEach((date, i) => {
      if (!between(date, settings)) return;
      dates.add(date);
      absences.add(`${date} ${cell(table.rows[i], table.mapping.studentId)}`);
    });
  }
  if (!dates.size) return null;
  // With this many absences a day on average, a share of exp(-average) of the days has none.
  let days = dates.size;
  for (let i = 0; i < 9; i++) days = dates.size / (1 - Math.exp(-absences.size / days));
  const weekdays = settings.recordsDate ? guessSchoolDays(settings) : null;
  return Math.round(Math.max(dates.size, Math.min(days, weekdays ?? days)));
}

// Counts the days for each student in one file. `idOf` gives the student ID in a row.
// With a row for each class period, a day counts by the share of its periods that were missed.
// Returns { days: Map of student ID to { missed, listed }, everyDay, unread }. `listed` is the number of
// days the file has for the student, and `everyDay` says that it also lists days a student was there.
export function countDays(table, settings, idOf) {
  const { rows, mapping: m } = table;
  const dates = datesIn(table);
  const absent = new Map(codesIn(table, settings.absentCodes).map(({ code, counts }) => [code, counts ? (Number(code) > 0 && Number(code) < 1 ? Number(code) : 1) : 0]));
  const perStudent = new Map();
  let unread = 0;
  rows.forEach((row, i) => {
    const id = idOf(row);
    if (!id) return;
    if (dates[i] === null) unread++;
    if (!perStudent.has(id)) perStudent.set(id, new Map());
    if (!between(dates[i], settings)) return;
    const missed = m.absenceCode < 0 ? 1 : (absent.get(cell(row, m.absenceCode)) ?? 0);
    const days = perStudent.get(id);
    if (!days.has(dates[i])) days.set(dates[i], []);
    days.get(dates[i]).push({ unit: cell(row, m.classPeriod) || cell(row, m.course), missed });
  });
  // Two rows for the same class period are one. Without a period, several rows for a day are taken as one each.
  const units = (all) => {
    if (all.some((a) => !a.unit)) return all.map((a) => a.missed);
    const byUnit = new Map();
    for (const a of all) byUnit.set(a.unit, Math.max(byUnit.get(a.unit) ?? 0, a.missed));
    return [...byUnit.values()];
  };
  // How many periods a day has. Students who are away all day show it.
  const counts = new Map();
  const names = new Set();
  for (const days of perStudent.values()) {
    for (const all of days.values()) {
      counts.set(units(all).length, (counts.get(units(all).length) ?? 0) + 1);
      for (const a of all) names.add(a.unit);
    }
  }
  const total = [...counts.values()].reduce((sum, n) => sum + n, 0);
  const most = (list) => list.sort((a, b) => b[1] - a[1])[0]?.[0] ?? 1;
  const share = (list) => list.reduce((sum, [, n]) => sum + n, 0) / total;
  const full = [...counts].filter(([n]) => n >= 4);
  // Nobody with two rows for one day means that a row is a day, whatever else the file says about it.
  const wholeDays = share([...counts].filter(([n]) => n > 1)) < 0.05;
  const periods = wholeDays ? 1 : share(full) > 0.1 ? most(full) : names.has("") ? most([...counts]) : names.size > 10 ? 7 : names.size;

  const days = new Map();
  let there = 0;
  for (const [id, all] of perStudent) {
    let missed = 0;
    for (const rowsOfDay of all.values()) {
      const share = Math.min(1, units(rowsOfDay).reduce((sum, n) => sum + n, 0) / periods);
      missed += share;
      if (!share) there++;
    }
    days.set(id, { missed: Math.round(missed * 2) / 2, listed: all.size });
  }
  const listed = [...days.values()].map((d) => d.listed).sort((a, b) => a - b);
  const everyDay = there > 0.7 * total && listed[Math.floor(listed.length / 2)] >= 0.7 * new Set(dates.filter((d) => between(d, settings))).size;
  return { days, everyDay, unread };
}
