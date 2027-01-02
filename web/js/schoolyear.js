// Reads the names schools give their grading periods, such as Q1, S1 or 2nd six weeks. Works out which
// grades are the newest, which are from earlier in the semester, and which are from the one before.
// Also reads school years, and counts school days between dates.
//
// Some schools give one final grade for the whole school year, or one for each trimester. There, `wholeYear`
// is true, or `trimester` is 1, 2 or 3, and that takes the place of the semester everywhere.

import { plain } from "./cells.js";

const ORDINALS = ["first", "second", "third", "fourth", "fifth", "sixth"];
const KINDS = [
  ["exam", /exam|midterm|^(e|ex|x|fe|m|f)$/],
  ["semester", /^(s|sm|sem|semester)$/],
  ["trimester", /^(tri|tr|trimester)$/],
  ["term", /^(t|term)$/],
  ["six weeks", /^(6 ?w(k|ks|eeks?)?|sw|six ?w(ks?|eeks?))$/],
  ["quarter", /^(q|qt|qtr|quarter|mp|marking period|gp|grading period|9 ?w(k|ks|eeks?)?|nw|nine ?w(ks?|eeks?)|cycle)$/],
  ["year", /^(y|yr|year|yearly|fy|full year|eoy)$/],
  ["final", /^(final|fin|fnl|fg|fa)$/],
];
const TOTALS = ["year", "final"];

// What a final grade covers.
export const spanOf = (settings) => (settings?.wholeYear ? "school year" : settings?.trimester ? "trimester" : "semester");
const isPart = ({ kind, n }) => Boolean(n) && kind !== "exam" && !TOTALS.includes(kind);

// { kind, n }, or null when the text does not name a grading period.
export function periodOf(text) {
  const all = text.toLowerCase().replace(/%/g, " ").replace(/[^a-z0-9]+/g, " ").trim();
  let words = all.replace(/\b20\d\d( (20)?\d\d)?\b|^\d\d \d\d\b/g, " ").replace(/\b(grades?|grd?|marks?|avg|average|percent(age)?|pct|score|letter)\b/g, " ").replace(/\s+/g, " ").trim();
  if (words !== "final" && !/exam/.test(words)) words = words.replace(/\bfinal\b/, "").trim();
  if (/^20\d\d (20)?\d\d$/.test(all)) return { kind: "year", n: null };
  if (/^(fall|spring)( sem(ester)?)?$/.test(words)) return { kind: "semester", n: words.startsWith("fall") ? 1 : 2 };
  words = words.replace(/^(\w+) /, (whole, first) => (ORDINALS.includes(first) ? `${ORDINALS.indexOf(first) + 1}th ` : whole));
  const [, before, name, after] = /^(?:(\d)(?:st|nd|rd|th) )?(.*?[a-z])(?: ?(\d))?$/.exec(words) ?? [];
  const kind = KINDS.find(([, pattern]) => pattern.test(name))?.[0];
  const n = Number(before ?? after ?? 0) || null;
  // "Semester grade" does not say which one, so it is a grade like any other.
  return kind && (n || kind === "exam" || TOTALS.includes(kind)) ? { kind, n } : null;
}

// The school year in a cell, as the year it begins in: "2025-26", "Fall 2025", "Spring 2026" and a
// PowerSchool term ID such as 3502 all give { begins: 2025 }. A year alone can also be the one it ends
// in, so 2026 gives { year: 2026 }. null when there is none.
export function schoolYearIn(text, header = "") {
  const pair = /(?<!\d|\d[-/])(20\d\d|\d\d)\s*[-\u2013/]\s*(20\d\d|\d\d)(?!\d|[-/]\d)/.exec(text);
  if (pair) {
    const [from, to] = [Number(pair[1]) % 100, Number(pair[2]) % 100];
    return to === (from + 1) % 100 ? { begins: 2000 + from } : null;
  }
  if (/\b(term|year) id\b/.test(plain(header))) {
    const id = /^\d{2}$|^[1-9]\d{3}$/.test(text.trim()) ? Number(text) : null;
    return id === null ? null : { begins: 1990 + (id < 100 ? id : Math.floor(id / 100)) };
  }
  const year = Number(/(?<!\d)20\d\d(?!\d)/.exec(text)?.[0]);
  if (!year) return null;
  const season = /\b(fall|autumn|winter|spring|summer)\b/i.exec(text)?.[1].toLowerCase();
  return season ? { begins: year - (["fall", "autumn"].includes(season) ? 0 : 1) } : { year };
}

// Whether the names of the periods in a file say that a final grade covers the whole year, because there
// is one for the year and none for a semester. null when they leave that open: the file has both, or
// goes past the second quarter and has neither.
export function namesWholeYear(found) {
  const [parts, has] = [found.filter(isPart), (kind) => found.some((p) => p.kind === kind)];
  const far = parts.some((p) => p.n > (p.kind === "six weeks" ? 3 : 2));
  if (has("semester")) return has("year") || has("final") ? null : false;
  // "2026-2027" can be there to say when a class meets, and "Final" can be about a semester.
  if (found.some((p) => p.kind === "year" && (p.n || parts.length)) || (has("final") && far)) return true;
  return far ? null : false;
}

// `found` lists the periods in a file, as { key, kind, n, filled }, with the number of grades in each.
// `over` is for a semester that has ended, to see how it stood before its last grading period, and
// `final` for how it ended. `now` is the key of the newest grades, when the counselor chose them, or ""
// when they say that this semester has none yet. `stored` is for a file that goes beyond this school
// year. Its grades are final ones, so `over` only takes those of periods that had ended by the date.
// The others still say which classes there were, so their keys are in `listed`. For `begun` see
// betweenSemesters().
// Returns the keys of the newest grades, those from earlier in the same semester and last semester's.
// A key is in `earlier` twice when it stands for two quarters. `part` is where the newest fall among
// the `parts` of the semester, or 0 for all of it. `ended` says that the file has grades from after
// them, so their grading period is over. The file has grades for that many `terms`, up to the `newest`.
// For a whole year, `past` says that their grading period is over by the date.
export function planPeriods(found, { date = "", over = false, final = false, now: chosen, wholeYear = false, trimester = null, stored = false, begun } = {}) {
  const { terms, parts, trimesters, placed, totals } = placesOf(found, spanOf({ wholeYear, trimester }), over || final ? null : trimester);
  const when = { date, over: over && !final, chosen, ended: over || final, stored, begun };
  const plan = wholeYear ? planYear(placed, totals[0], terms, parts, when) : planTerm(placed, totals, terms, parts, { ...when, trimesters, trimester });
  if (!final) return plan;
  // Without a final grade, it is the average of the grading periods.
  const own = chosen ?? plan.final;
  return { ...plan, now: own ?? plan.now, earlier: own === null ? plan.earlier : [], last: null };
}

// Where the periods in a file fall: `term` is the semester or trimester, `part` the place in it, or 0
// for a grade that covers all of it. `totals` are the grades for the whole year. `span` is what a final
// grade covers, when somebody has said so, and `now` the trimester it is.
export function placesOf(found, span = null, now = null) {
  const most = (...kinds) => Math.max(0, ...found.filter((p) => kinds.includes(p.kind)).map((p) => p.n));
  // T1 to T3 are trimesters. With a T4 or a semester beside them they are quarters, and so they are where
  // a final grade covers a semester. Where it covers a trimester, each can have two marking periods.
  const thirds = most("term") > 0 && most("term") < 4 && !most("semester");
  const marking = most("quarter", "six weeks");
  const trimesters = most("trimester") > 0 || (thirds && span !== "semester") || (span === "trimester" && !most("semester", "term"));
  const [terms, parts] = [trimesters ? 3 : 2, trimesters || most("six weeks") > 0 || most("quarter") > 4 ? 6 : 4];
  // Three marking periods are the trimesters themselves, unless there are grades for a later one already.
  const ahead = now !== null && found.some((p) => p.filled && p.n > now);
  const themselves = marking <= 3 && !ahead && !thirds && !most("trimester");
  const wholeTerm = trimesters ? ["trimester", "term", ...(themselves ? ["quarter", "six weeks"] : [])] : ["semester"];
  const placed = found.filter(isPart).map((p) => (wholeTerm.includes(p.kind) ? { ...p, term: p.n, part: 0 } : { ...p, term: Math.ceil((p.n * terms) / parts), part: ((p.n - 1) % (parts / terms)) + 1 }));
  const totals = found.filter((p) => TOTALS.includes(p.kind) && p.filled).sort((a, b) => b.filled - a.filled);
  return { terms, parts, trimesters, placed, totals };
}

const fullestOf = (pieces) => Math.max(0, ...pieces.map((p) => p.filled));

// Of the grading periods that the semester or year is made up of, those that had ended by the date, or
// were within about two weeks of it.
const endedBy = (pieces, date, parts, span) => {
  const days = date ? guessSchoolDays({ recordsDate: date, ...span }) : null;
  return pieces.filter((p) => p.part <= ((days ?? 0) / termLength(span)) * parts + 0.25);
};

function planTerm(placed, totals, terms, parts, { date, over, chosen, ended, stored, begun, trimesters, trimester }) {
  const day = date.slice(5);
  const open = !trimesters && betweenSemesters(date);
  const byDate = trimesters ? trimester : !day || (open && begun === undefined && day <= EARLY) ? null : day >= NEW_YEAR || (open && begun === false) ? 1 : 2;
  const withGrades = new Set(placed.filter((p) => p.filled).map((p) => p.term));
  const newest = Math.max(0, ...withGrades);
  const picked = placed.find((p) => p.key === chosen);
  const term = picked?.term ?? (placed.some((p) => p.term === byDate) ? byDate : newest || 1);

  const inTerm = (t) => {
    const all = placed.filter((p) => p.term === t);
    return { total: all.find((p) => p.part === 0), pieces: all.filter((p) => p.part > 0).sort((a, b) => a.part - b.part) };
  };
  const endOf = ({ total: whole, pieces: some }) => (whole?.filled ? whole : some.filter((p) => p.filled).at(-1))?.key ?? null;
  const counts = { parts: parts / terms, terms: withGrades.size, newest, trimesters };
  const listed = over && stored ? [...placed.filter((p) => p.term === term), ...totals].map((p) => p.key) : [];
  const nothingYet = (before) => ({ now: null, earlier: [], last: endOf(inTerm(before)), final: null, part: 0, ended: false, listed, ...counts });
  // Once the fall is over, a file with nothing newer has last semester's grades.
  if (chosen === "" || (byDate > term && (begun || !open) && !picked && !ended)) return nothingYet(over ? term - 1 : trimesters && trimester ? Math.min(newest, trimester - 1) : newest || 1);
  let { total, pieces } = inTerm(term);
  const fullest = fullestOf(pieces);
  // A grade for the year says little about one semester.
  const final = (total?.filled ? total : totals.find((p) => p.kind === "final" || !fullest))?.key ?? null;
  if (over && stored && !picked) {
    pieces = endedBy(pieces, date, parts / terms, trimesters ? { trimester } : { begun });
    if (!fullestOf(pieces)) return nothingYet(term - 1);
    total = undefined;
  } else if (over && fullest) {
    total = undefined;
    if (pieces.length > 1 && pieces.at(-1).part === parts / terms && pieces.at(-1).filled > fullest / 2) pieces = pieces.slice(0, -1);
  }

  // A few grades can be entered early or by mistake.
  const graded = pieces.filter((p) => p.filled > fullest / 50);
  const useTotal = total?.filled && total.filled >= 0.8 * fullest;
  const now = picked ?? (useTotal ? total : (graded.at(-1) ?? total ?? pieces[0] ?? totals[0]));
  const later = (p) => p.term === term && p.filled > 0 && (p.part > now.part || (over && p.part === 0));
  return {
    now: now?.key ?? null,
    earlier: graded.filter((p) => p.part < now.part).map((p) => p.key),
    last: endOf(inTerm(term - 1)),
    final,
    part: now?.part ?? 0,
    ended: now?.part > 0 && placed.some(later),
    listed,
    ...counts,
  };
}

// The year as a whole. The grade of a semester stands for its quarters when the file does not have them.
function planYear(placed, year, terms, parts, { date, over, chosen, stored }) {
  const quarters = placed.filter((p) => p.part > 0);
  const each = quarters.some((p) => p.filled) ? parts / terms : 1;
  const totalOf = (term) => placed.find((p) => p.part === 0 && p.term === term);
  let pieces = Array.from({ length: terms * each }, (_, i) => {
    const term = Math.floor(i / each) + 1;
    const own = quarters.find((p) => p.term === term && p.part === (i % each) + 1);
    const best = each > 1 && quarters.some((p) => p.term === term && p.filled) ? own : (totalOf(term) ?? own);
    return best && { ...best, part: i + 1 };
  }).filter(Boolean);
  const all = pieces;
  const listed = over && stored ? [...placed, ...(year ? [year] : [])].map((p) => p.key) : [];
  const none = { now: null, earlier: [], last: null, final: year?.key ?? null, part: 0, parts: terms * each, ended: false, past: false, listed, terms: 1 };
  if (chosen === "") return none;
  if (over && stored && !placed.some((p) => p.key === chosen)) {
    pieces = endedBy(pieces, date, terms * each, WHOLE_YEAR);
    if (!fullestOf(pieces)) return none;
  } else if (over) {
    // What was over by that date. Halfway without one.
    const share = date ? guessSchoolDays({ recordsDate: date, ...WHOLE_YEAR }) / termLength(WHOLE_YEAR) : 0.5;
    pieces = pieces.filter((p) => p.part <= Math.max(1, Math.min(terms * each - 1, Math.floor(share * terms * each + 0.1))));
  }
  const fullest = fullestOf(pieces);
  const graded = pieces.filter((p) => p.filled > fullest / 50);
  const picked = pieces.find((p) => p.key === chosen) ?? placed.find((p) => p.key === chosen);
  const newest = picked ?? graded.at(-1) ?? pieces[0];
  // A grade for the year so far says more than one quarter without those before it.
  const known = graded.filter((p) => p.part < newest?.part && p.key !== newest.key);
  const now = !picked && !over && year && year.filled >= 0.8 * fullest && known.length < newest?.part - 1 ? year : (newest ?? year);
  const part = now === year ? 0 : (now?.part ?? 0);
  return {
    ...none,
    now: now?.key ?? null,
    earlier: part ? known.map((p) => p.key) : [],
    part,
    ended: part > 0 && all.some((p) => p.part > part && p.key !== now.key && p.filled > 0),
    past: part > 0 && Boolean(date) && guessSchoolDays({ recordsDate: date, ...WHOLE_YEAR }) >= (termLength(WHOLE_YEAR) / (terms * each)) * part,
  };
}

// From this day on a date belongs to the next school year. Most schools start in August, and the first
// ones, in Arizona, in the middle of July.
export const NEW_YEAR = "07-10";

// Whether what is known about 9th graders from before is from middle school. It is until December, in the
// first trimester, and all year where a grade covers the whole year. Later in the fall their grades count
// for nearly everything.
export const newToHighSchool = ({ recordsDate, wholeYear, trimester }) => wholeYear === true || (trimester ? trimester === 1 : Boolean(recordsDate) && recordsDate.slice(5) >= NEW_YEAR && recordsDate.slice(5) < "12-01");

// The spring begins in the first days of January at some schools and in early February at others. In
// between, the date alone does not say which semester it is. `begun` does: false, or about when the
// spring began, and undefined while nobody has said.
const [EARLY, LATE] = ["01-25", "02-10"];
export const betweenSemesters = (date) => date !== "" && date.slice(5) <= LATE;
export const mostlyFall = (date) => date !== "" && date.slice(5) <= EARLY;
export const guessSpring = (date) => `${date.slice(0, 4)}-${mostlyFall(date) ? "01-03" : "01-20"}`;
// What was known on one date about the spring holds on the other dates in it.
export const sameSpring = (begun, date) => (begun && begun.slice(0, 4) === date.slice(0, 4) && date.slice(5) < NEW_YEAR ? begun : undefined);

const yearOf = (date) => Number(date.slice(0, 4)) - (date.slice(5) < NEW_YEAR ? 1 : 0);

// Most trimesters begin around these days. At some schools the second and the third do up to three weeks
// before or after them, so the date alone does not say which one it is between `from` and `to`.
const TRIMESTERS = [
  { begins: "08-25" },
  { begins: "11-24", from: "11-01", to: "12-13" },
  { begins: "03-04", from: "02-10", to: "03-24" },
];
export const trimesterBegins = (trimester, date) => `${yearOf(date) + (trimester === 3 ? 1 : 0)}-${TRIMESTERS[trimester - 1].begins}`;
const trimesterBy = (day) => (day >= NEW_YEAR ? (day < TRIMESTERS[1].begins ? 1 : 2) : day < TRIMESTERS[2].begins ? 2 : 3);
const mayBegin = (day) => TRIMESTERS.findIndex((t) => day >= t.from && day <= t.to) + 1;
// The last trimester that can have begun by a date.
export const latestTrimester = (date) => mayBegin(date.slice(5)) || trimesterBy(date.slice(5));

// Which trimester a date is in. `newest` is the last one with grades in the files, and `before` has the
// settings of the last records in the work file. `sure` is false when only the counselor may know.
export function guessTrimester(date, { newest = 0, before = null } = {}) {
  if (!date) return { trimester: newest || 1, sure: true };
  const [byDate, next] = [trimesterBy, mayBegin].map((of) => of(date.slice(5)));
  if (!next || newest >= next) return { trimester: Math.max(byDate, newest), sure: true };
  const known = before?.trimester && yearOf(before.recordsDate) === yearOf(date) ? before : {};
  if (known.trimester >= next) return { trimester: known.trimester, sure: true };
  if (known.termEnds) return { trimester: date > known.termEnds ? next : next - 1, sure: true };
  return { trimester: byDate, sure: false };
}

// The semester a date falls in, such as "Fall 2026", the trimester, such as "Trimester 2, 2026-27", or the
// school year, such as "2026-27".
export function semesterOf(date, { wholeYear = false, trimester = null, begun = !mostlyFall(date) } = {}) {
  const [year, day, first] = [Number(date.slice(0, 4)), date.slice(5), yearOf(date)];
  const schoolYear = `${first}-${String(first + 1).slice(2)}`;
  if (wholeYear || trimester) return wholeYear ? schoolYear : `Trimester ${trimester}, ${schoolYear}`;
  return day >= NEW_YEAR || (betweenSemesters(date) && !begun) ? `Fall ${first}` : `Spring ${year}`;
}

// About how many school days a final grade covers, going by the dates alone.
export const termLength = ({ wholeYear, trimester }) => (wholeYear ? 176 : trimester ? 59 : 88);
export const WHOLE_YEAR = { wholeYear: true };

const dayBefore = (date) => new Date(Date.parse(`${date}T12:00Z`) - 864e5).toISOString().slice(0, 10);

// Weekdays after one date, up to and including another, without the last week of December.
// Other holidays are not known, so it runs a little high.
export function weekdaysAfter(from, to) {
  const end = Date.parse(`${to}T12:00Z`);
  let days = 0;
  for (let d = Date.parse(`${from}T12:00Z`) + 864e5; d <= end && days < 260; d += 864e5) {
    const day = new Date(d);
    const date = day.toISOString().slice(5, 10);
    if (day.getUTCDay() % 6 && date < "12-24" && date !== "01-01") days++;
  }
  return days;
}

// How many school days of the semester have passed, going by the dates alone. A US semester has
// about 88 and most start in late August or late January. Null in January, when one ends and
// the next begins, unless the first or last day is known or whether the next has `begun`.
export function guessSchoolDays({ recordsDate, termStarts, termEnds, wholeYear = false, trimester = null, begun }) {
  if (termStarts && termStarts <= recordsDate) return Math.max(1, weekdaysAfter(dayBefore(termStarts), recordsDate));
  const left = termEnds && termEnds >= recordsDate ? weekdaysAfter(recordsDate, termEnds) : null;
  const [year, date] = [recordsDate.slice(0, 4), recordsDate.slice(5)];
  const length = termLength({ wholeYear, trimester });
  let passed = null;
  if (left !== null && left <= Math.min(90, length + 2)) passed = length - left;
  else if (trimester && !wholeYear) passed = weekdaysAfter(trimesterBegins(trimester, recordsDate), recordsDate);
  else if (date >= NEW_YEAR) passed = Math.min(88, weekdaysAfter(`${year}-08-25`, recordsDate));
  // A fall that runs into January started in September.
  else if (begun === false && betweenSemesters(recordsDate)) passed = Math.min(88, weekdaysAfter(`${year - 1}-09-05`, recordsDate));
  else if (begun || !mostlyFall(recordsDate)) passed = length - 88 + weekdaysAfter(begun || guessSpring(recordsDate), recordsDate);
  else if (wholeYear) passed = 88;
  return passed === null ? null : Math.min(length, Math.max(3, passed));
}
