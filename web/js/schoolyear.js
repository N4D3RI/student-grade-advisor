// Reads the names schools give their grading periods, such as Q1, S1 or 2nd six weeks. Works out which
// grades are the newest, which are from earlier in the semester, and which are from the one before.
// Also counts school days between dates.
//
// Some schools give one final grade for the whole school year. There, `wholeYear` is true and the year
// takes the place of the semester everywhere.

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
// `final` for how it ended. `now` is the key of the newest grades, when the counselor chose them.
// Returns the keys of the newest grades, those from earlier in the same semester and last semester's.
// A key is in `earlier` twice when it stands for two quarters. `part` is where the newest fall among
// the `parts` of the semester, or 0 for all of it. `ended` says that the file has grades from after
// them, so their grading period is over, and `terms` how many semesters it has grades for. For a whole
// year, `past` says that their grading period is over by the date.
export function planPeriods(found, { date = "", over = false, final = false, now: chosen, wholeYear = false } = {}) {
  const most = (...kinds) => Math.max(0, ...found.filter((p) => kinds.includes(p.kind)).map((p) => p.n));
  // T1 to T3 are trimesters. With a T4 or a semester beside them they are quarters.
  const trimesters = most("trimester") > 0 || (most("term") > 0 && most("term") < 4 && !most("semester"));
  const [terms, parts] = [trimesters ? 3 : 2, most("six weeks") > 0 || most("quarter") > 4 ? 6 : 4];
  const wholeTerm = trimesters ? ["trimester", "term"] : ["semester"];
  const placed = found.filter(isPart).map((p) => (wholeTerm.includes(p.kind) ? { ...p, term: p.n, part: 0 } : { ...p, term: Math.ceil((p.n * terms) / parts), part: ((p.n - 1) % (parts / terms)) + 1 }));
  const totals = found.filter((p) => TOTALS.includes(p.kind) && p.filled).sort((a, b) => b.filled - a.filled);
  const when = { date, over: over && !final, chosen };
  const plan = wholeYear ? planYear(placed, totals[0], terms, parts, when) : planTerm(placed, totals, terms, parts, { ...when, trimesters });
  if (!final) return plan;
  // Without a final grade, it is the average of the grading periods.
  const own = chosen ?? plan.final;
  return { ...plan, now: own ?? plan.now, earlier: own === null ? plan.earlier : [], last: null };
}

const fullestOf = (pieces) => Math.max(0, ...pieces.map((p) => p.filled));

function planTerm(placed, totals, terms, parts, { date, over, chosen, trimesters }) {
  const day = date.slice(5);
  const byDate = trimesters || !day ? null : day >= "08-01" ? 1 : day > "01-25" ? 2 : null;
  const newest = Math.max(1, ...placed.filter((p) => p.filled).map((p) => p.term));
  const picked = placed.find((p) => p.key === chosen);
  const term = picked?.term ?? (placed.some((p) => p.term === byDate) ? byDate : newest);

  const inTerm = (t) => {
    const all = placed.filter((p) => p.term === t);
    return { total: all.find((p) => p.part === 0), pieces: all.filter((p) => p.part > 0).sort((a, b) => a.part - b.part) };
  };
  let { total, pieces } = inTerm(term);
  const fullest = fullestOf(pieces);
  // A grade for the year says little about one semester.
  const final = (total?.filled ? total : totals.find((p) => p.kind === "final" || !fullest))?.key ?? null;
  if (over && fullest) {
    total = undefined;
    if (pieces.length > 1 && pieces.at(-1).part === parts / terms && pieces.at(-1).filled > fullest / 2) pieces = pieces.slice(0, -1);
  }

  // A few grades can be entered early or by mistake.
  const begun = pieces.filter((p) => p.filled > fullest / 50);
  const useTotal = total?.filled && total.filled >= 0.8 * fullest;
  const now = picked ?? (useTotal ? total : (begun.at(-1) ?? total ?? pieces[0] ?? totals[0]));
  const before = inTerm(term - 1);
  const later = (p) => p.term === term && p.filled > 0 && (p.part > now.part || (over && p.part === 0));
  return {
    now: now?.key ?? null,
    earlier: begun.filter((p) => p.part < now.part).map((p) => p.key),
    last: (before.total?.filled ? before.total : before.pieces.filter((p) => p.filled).at(-1))?.key ?? null,
    final,
    part: now?.part ?? 0,
    parts: parts / terms,
    ended: now?.part > 0 && placed.some(later),
    terms: new Set(placed.filter((p) => p.filled).map((p) => p.term)).size,
  };
}

// The year as a whole. The grade of a semester stands for its quarters when the file does not have them.
function planYear(placed, year, terms, parts, { date, over, chosen }) {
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
  if (over) {
    // What was over by that date. Halfway without one.
    const share = date ? guessSchoolDays({ recordsDate: date, wholeYear: true }) / termLength(true) : 0.5;
    pieces = pieces.filter((p) => p.part <= Math.max(1, Math.min(terms * each - 1, Math.floor(share * terms * each + 0.1))));
  }
  const fullest = fullestOf(pieces);
  const begun = pieces.filter((p) => p.filled > fullest / 50);
  const picked = pieces.find((p) => p.key === chosen) ?? placed.find((p) => p.key === chosen);
  const newest = picked ?? begun.at(-1) ?? pieces[0];
  // A grade for the year so far says more than one quarter without those before it.
  const known = begun.filter((p) => p.part < newest?.part && p.key !== newest.key);
  const now = !picked && !over && year && year.filled >= 0.8 * fullest && known.length < newest?.part - 1 ? year : (newest ?? year);
  const part = now === year ? 0 : (now?.part ?? 0);
  return {
    now: now?.key ?? null,
    earlier: part ? known.map((p) => p.key) : [],
    last: null,
    final: year?.key ?? null,
    part,
    parts: terms * each,
    ended: part > 0 && all.some((p) => p.part > part && p.key !== now.key && p.filled > 0),
    past: part > 0 && Boolean(date) && guessSchoolDays({ recordsDate: date, wholeYear: true }) >= (termLength(true) / (terms * each)) * part,
    terms: 1,
  };
}

// The semester a date falls in, such as "Fall 2026", or the school year, such as "2026-27". Most of
// January still counts as the fall.
export function semesterOf(date, wholeYear = false) {
  const [year, day] = [Number(date.slice(0, 4)), date.slice(5)];
  const first = day >= "08-01" ? year : year - 1;
  if (wholeYear) return `${first}-${String(first + 1).slice(2)}`;
  return day > "01-25" && day < "08-01" ? `Spring ${year}` : `Fall ${first}`;
}

// About how many school days a final grade covers, going by the dates alone.
export const termLength = (wholeYear) => (wholeYear ? 176 : 88);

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
// the next begins, unless the first or last day is known.
export function guessSchoolDays({ recordsDate, termStarts, termEnds, wholeYear = false }) {
  if (termStarts && termStarts <= recordsDate) return Math.max(1, weekdaysAfter(dayBefore(termStarts), recordsDate));
  const left = termEnds && termEnds >= recordsDate ? weekdaysAfter(recordsDate, termEnds) : null;
  const [year, date] = [recordsDate.slice(0, 4), recordsDate.slice(5)];
  const length = termLength(wholeYear);
  let passed = null;
  if (left !== null && left <= 90) passed = length - left;
  else if (date >= "08-01") passed = Math.min(88, weekdaysAfter(`${year}-08-25`, recordsDate));
  else if (date > "01-25") passed = length - 88 + weekdaysAfter(`${year}-01-20`, recordsDate);
  else if (wholeYear) passed = 88;
  return passed === null ? null : Math.min(length, Math.max(3, passed));
}
