// Reads the names schools give their grading periods, such as Q1, S1 or 2nd six weeks. Works out which
// grades are the newest, which are from earlier in the semester, and which are from the one before.
// Also counts school days between dates.

const ORDINALS = ["first", "second", "third", "fourth", "fifth", "sixth"];
const KINDS = [
  ["exam", /exam|midterm|^(e|ex|x|fe|m|f)$/],
  ["semester", /^(s|sm|sem|semester)$/],
  ["trimester", /^(tri|tr|trimester)$/],
  ["term", /^(t|term)$/],
  ["six weeks", /^(6 ?w(k|ks|eeks?)?|sw|six ?w(ks?|eeks?))$/],
  ["quarter", /^(q|qt|qtr|quarter|mp|marking period|gp|grading period|9 ?w(k|ks|eeks?)?|nw|nine ?w(ks?|eeks?)|cycle)$/],
  ["year", /^(y|yr|year|fy|full year|final)$/],
];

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
  return kind && (n || kind === "exam" || kind === "year") ? { kind, n } : null;
}

// `found` lists the periods in a file, as { key, kind, n, filled }, with the number of grades in each.
// `over` is for a semester that has ended, to see how it stood before its last grading period.
// `now` is the key of the newest grades, when the counselor chose them.
// Returns the keys of the newest grades, those from earlier in the same semester, last semester's and
// the final ones. `part` is where the newest fall among the `parts` of the semester, or 0 for all of it.
// `ended` says that the file has grades from after them, so their grading period is over, and
// `terms` how many semesters it has grades for.
export function planPeriods(found, { date = "", over = false, now: chosen } = {}) {
  const most = (...kinds) => Math.max(0, ...found.filter((p) => kinds.includes(p.kind)).map((p) => p.n));
  // T1 to T3 are trimesters. With a T4 or a semester beside them they are quarters.
  const trimesters = most("trimester") > 0 || (most("term") > 0 && most("term") < 4 && !most("semester"));
  const [terms, parts] = [trimesters ? 3 : 2, most("six weeks") > 0 || most("quarter") > 4 ? 6 : 4];
  const wholeTerm = trimesters ? ["trimester", "term"] : ["semester"];
  const placed = found.filter((p) => !["exam", "year"].includes(p.kind)).map((p) => (wholeTerm.includes(p.kind) ? { ...p, term: p.n, part: 0 } : { ...p, term: Math.ceil((p.n * terms) / parts), part: ((p.n - 1) % (parts / terms)) + 1 }));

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
  const year = found.find((p) => p.kind === "year" && p.filled);
  const final = (total?.filled ? total : year)?.key ?? null;
  const fullest = Math.max(0, ...pieces.map((p) => p.filled));
  if (over && fullest) {
    total = undefined;
    if (pieces.length > 1 && pieces.at(-1).part === parts / terms && pieces.at(-1).filled > fullest / 2) pieces = pieces.slice(0, -1);
  }

  // A few grades can be entered early or by mistake.
  const begun = pieces.filter((p) => p.filled > fullest / 50);
  const useTotal = total?.filled && total.filled >= 0.8 * fullest;
  const now = picked ?? (useTotal ? total : (begun.at(-1) ?? total ?? pieces[0] ?? year));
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

// The semester a date falls in, such as "Fall 2026". Most of January still counts as the fall.
export function semesterOf(date) {
  const [year, day] = [Number(date.slice(0, 4)), date.slice(5)];
  return day >= "08-01" ? `Fall ${year}` : day > "01-25" ? `Spring ${year}` : `Fall ${year - 1}`;
}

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
export function guessSchoolDays({ recordsDate, termStarts, termEnds }) {
  if (termStarts && termStarts <= recordsDate) return Math.max(1, weekdaysAfter(dayBefore(termStarts), recordsDate));
  const left = termEnds && termEnds >= recordsDate ? weekdaysAfter(recordsDate, termEnds) : null;
  const [year, date] = [recordsDate.slice(0, 4), recordsDate.slice(5)];
  let passed = null;
  if (left !== null && left <= 90) passed = 88 - left;
  else if (date >= "08-01") passed = weekdaysAfter(`${year}-08-25`, recordsDate);
  else if (date > "01-25") passed = weekdaysAfter(`${year}-01-20`, recordsDate);
  return passed === null ? null : Math.min(88, Math.max(3, passed));
}
