// Who to see this week. Scoring decides the order. This only decides how far down it the week reaches.

const SEEN = ["started", "completed", "declined"];

// The Monday of the week that holds this date, as YYYY-MM-DD.
export function weekStart(date) {
  const d = new Date(`${date}T12:00Z`);
  d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7));
  return d.toISOString().slice(0, 10);
}

export const inOrder = (a, b) => (a.result.order ?? Infinity) - (b.result.order ?? Infinity) || a.student.name.localeCompare(b.student.name);

// `entries` are { student, result }. Returns the entries for this week with `seenOn` filled in.
// A student seen in an earlier week steps aside so the next one gets a turn, and comes back
// if newer records still show warning signs.
export function weeklyPlan(entries, records, { recordsDate, perWeek, today }) {
  const monday = weekStart(today);
  const seenThisWeek = new Map();
  const seenEarlier = new Set();
  for (const r of records) {
    if (r.type !== "help" || r.kind === "none" || !SEEN.includes(r.status) || r.startedOn > today) continue;
    if (r.startedOn >= monday) seenThisWeek.set(r.studentId, r.startedOn);
    else if (r.startedOn >= recordsDate) seenEarlier.add(r.studentId);
  }
  // Everyone scoring has ranked, not only those it flagged, so the list can move on past students already seen.
  const ranked = entries.filter((e) => e.result.order !== null).sort(inOrder);
  const due = ranked.filter(({ student: { studentId: id } }) => seenThisWeek.has(id) || !seenEarlier.has(id));
  const chosen = due.slice(0, perWeek).map((e) => ({ ...e, seenOn: seenThisWeek.get(e.student.studentId) ?? null }));
  const waiting = due.slice(perWeek);
  const last = chosen.at(-1)?.result.order;
  return {
    chosen,
    waiting: waiting.length,
    // The cut between equal students is only alphabetical, so the page says so.
    tied: waiting.filter((e) => e.result.order === last).length,
    seenEarlier: ranked.length - due.length,
  };
}
