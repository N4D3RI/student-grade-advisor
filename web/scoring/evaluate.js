// Measures how often past flags were right, once outcomes are known.
//
// F1 is reported but should not steer changes alone. If a counselor helps a
// flagged student and the student then passes, that correct flag looks like a
// mistake. Students who were helped are therefore also reported separately.

/** Wilson 95% interval. Small schools give wide ones, and that should show. */
function proportion(hits, total) {
  if (total === 0) return { value: null, low: null, high: null, hits, total };
  const z = 1.959964;
  const p = hits / total;
  const scale = 1 + (z * z) / total;
  const centre = (p + (z * z) / (2 * total)) / scale;
  const spread = (z / scale) * Math.sqrt((p * (1 - p)) / total + (z * z) / (4 * total * total));
  return {
    value: p,
    low: Math.max(0, centre - spread),
    high: Math.min(1, centre + spread),
    hits,
    total,
  };
}

function summarize(records) {
  const count = (flagged, struggled) =>
    records.filter((r) => r.flagged === flagged && r.struggled === struggled).length;
  const caught = count(true, true);
  const falseAlarms = count(true, false);
  const missed = count(false, true);
  const wrong = 2 * caught + falseAlarms + missed;
  return {
    students: records.length,
    caught,
    falseAlarms,
    missed,
    correctlyNotFlagged: count(false, false),
    // Of those flagged, how many struggled. Compare with baseRate, which is
    // what picking students at random would score.
    precision: proportion(caught, caught + falseAlarms),
    // Of those who struggled, how many were flagged.
    recall: proportion(caught, caught + missed),
    baseRate: proportion(caught + missed, records.length),
    f1: wrong === 0 ? null : (2 * caught) / wrong,
  };
}

/**
 * records: [{ flagged, level, gradeLevel, struggled, helped }]
 * struggled and helped are true, false, or null when nobody knows.
 */
export function evaluate(records) {
  for (const record of records) {
    if (typeof record.flagged !== "boolean") throw new TypeError("flagged must be true or false");
  }
  const known = records.filter((r) => typeof r.struggled === "boolean");
  // Most of the evidence behind the cutoffs is about ninth graders, so one
  // overall number could hide a rule that fails for the other grades.
  const grades = [...new Set(known.map((r) => r.gradeLevel ?? "unknown"))].sort();
  return {
    all: summarize(known),
    byGrade: Object.fromEntries(grades.map((grade) =>
      [grade, summarize(known.filter((r) => (r.gradeLevel ?? "unknown") === grade))])),
    notHelped: summarize(known.filter((r) => r.helped === false)),
    helped: summarize(known.filter((r) => r.helped === true)),
    helpUnknown: known.filter((r) => typeof r.helped !== "boolean").length,
    outcomeUnknown: records.length - known.length,
    // Missed because the record was incomplete, not because a rule was wrong.
    missedForLackOfData: known.filter((r) => r.level === "not_enough_data" && r.struggled).length,
  };
}
