// Learns from a semester that is over how sure scoring can be at one school.
//
// This never changes who comes first. On real records, learning from one school
// did not put students in a better order. It did get much better at saying who
// will fail a class, and how many (README.md has the numbers).
//
// Three numbers are learned:
//   higher    above 0 when marks at this school end higher than scoring expects
//   sharper   above 1 when they move less than it expects, so a mark says more
//   together  below 1 when a student's classes tend to go well or badly together
//
// A case is one student: { classes, failed }. `classes` comes from outlookOf()
// in score.js, partway through the semester. `failed` says how it ended.

export const NOTHING_LEARNED = Object.freeze({ higher: 0, sharper: 1, together: 1 });

// Guess: how far each number usually is from nothing learned, the last two as
// logarithms. A small school needs clear evidence to move them further.
const USUAL = [0.7, 0.25, 0.25];

/** The chance of failing at least one class, by what was learned. */
export function chanceOfFailing(classes, { higher, sharper, together } = NOTHING_LEARNED) {
  const passing = classes.reduce((sum, { weight, most, x }) =>
    sum + weight * Math.log(1 - most / (1 + Math.exp(higher + sharper * x))), 0);
  return 1 - Math.exp(together * passing);
}

/** How surprising the end was. Being sure and wrong costs the most. */
const surprise = (chance, failed) => -Math.log(Math.max(failed ? chance : 1 - chance, 1e-6));

/** The three numbers that make these cases the least surprising. */
export function learn(cases) {
  const read = ([a, b, c]) => ({ higher: a, sharper: Math.exp(b), together: Math.exp(c) });
  const cost = (at) => {
    const learned = read(at);
    return cases.reduce((sum, { classes, failed }) => sum + surprise(chanceOfFailing(classes, learned), failed), 0)
      + at.reduce((sum, value, i) => sum + (value / USUAL[i]) ** 2, 0) / 2;
  };
  // Tries a step up and down for each number, and halves the steps when none helps.
  let at = [0, 0, 0];
  let best = cost(at);
  for (let step = 0.4; step > 0.001; step /= 2) {
    for (let moved = true; moved;) {
      moved = false;
      for (const change of [[1, 0, 0], [0, 1, 0], [0, 0, 1]].flatMap((c) => [c, c.map((x) => -x)])) {
        const next = at.map((value, i) => value + step * change[i]);
        const now = cost(next);
        if (now < best) [at, best, moved] = [next, now, true];
      }
    }
  }
  const { higher, sharper, together } = read(at);
  const round = (x) => Math.round(x * 1000) / 1000;
  return { higher: round(higher), sharper: round(sharper), together: round(together) };
}

/**
 * What scoring would have said with these numbers, and how often it was right.
 * It names as many students as it expects to fail, the most likely first.
 */
function sayings(cases, learned) {
  const all = cases.map(({ classes, failed }) => ({ chance: chanceOfFailing(classes, learned), failed }))
    .sort((a, b) => b.chance - a.chance);
  const expected = all.reduce((sum, { chance }) => sum + chance, 0);
  const named = Math.round(expected);
  const failing = (list) => list.filter((c) => c.failed).length;
  // Students as likely as the last one named count in part.
  const above = all.filter(({ chance }) => chance > all[named - 1]?.chance);
  const tied = all.filter(({ chance }) => chance === all[named - 1]?.chance);
  const right = tied.length === 0 ? 0 : failing(above) + ((named - above.length) * failing(tied)) / tied.length;
  const failed = failing(all);
  return { expected, named, right, f1: named + failed === 0 ? null : (2 * right) / (named + failed) };
}

/**
 * Tries out on another semester what was learned from one. `gain` is how much
 * less surprising the end was for the average student, and `error` its standard
 * error. It is only `better` when the gain is larger than that, and the number
 * of students expected to fail came no further from how many did.
 */
export function tryOut(cases, learned) {
  const gains = cases.map(({ classes, failed }) =>
    surprise(chanceOfFailing(classes), failed) - surprise(chanceOfFailing(classes, learned), failed));
  const gain = gains.reduce((sum, g) => sum + g, 0) / gains.length;
  const error = Math.sqrt(gains.reduce((sum, g) => sum + (g - gain) ** 2, 0) / (gains.length - 1) / gains.length);
  const failed = cases.filter((c) => c.failed).length;
  const [before, after] = [sayings(cases, NOTHING_LEARNED), sayings(cases, learned)];
  const closer = Math.abs(after.expected - failed) <= Math.abs(before.expected - failed);
  return { students: cases.length, failed, before, after, gain, error, better: gain > error && closer };
}
