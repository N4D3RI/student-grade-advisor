// Made-up students. The same every time, and read through the same path as a real file.

const FIRST = ["Ava", "Mateo", "Priya", "Jordan", "Lena", "Omar", "Grace", "Tyrell", "Mei", "Lucas", "Nadia", "Caleb", "Rosa", "Ethan", "Zoe", "Samir", "Hannah", "Diego", "Imani", "Noah"];
const LAST = ["Brooks", "Rivera", "Shah", "Ellis", "Novak", "Haddad", "Kim", "Coleman", "Lindqvist", "Okafor", "Pereira", "Walsh"];
const COURSES = { 9: ["Algebra 1", "Biology", "English 9", "World History", "Spanish 1"], 10: ["Geometry", "Chemistry", "English 10", "World History", "Spanish 2"], 11: ["Algebra 2", "Physics", "English 11", "US History", "Art"], 12: ["Statistics", "Environmental Science", "English 12", "Government", "Economics"] };
const DAYS = 74;

export function sampleFiles(count = 60) {
  let seed = 20261;
  const random = () => {
    seed = (seed * 16807) % 2147483647;
    return seed / 2147483647;
  };
  const grades = ["Student ID,Student Name,Grade Level,Course,Current Grade"];
  const attendance = ["Student ID,Student Name,Days Absent,Days Enrolled"];
  for (let i = 0; i < count; i++) {
    const id = `S${1001 + i}`;
    const name = `${FIRST[i % FIRST.length]} ${LAST[(i * 5 + Math.floor(i / 12)) % LAST.length]}`;
    const level = 9 + Math.floor(random() * 4);
    const base = 68 + random() * 26;
    const absent = Math.floor(random() ** 4 * 22);
    // Two students with gaps, because real exports have them.
    if (i !== 17) for (const course of COURSES[level]) grades.push(`${id},${name},${level},${course},${Math.min(100, Math.round(base - absent * 0.7 + random() * 18 - 9))}`);
    if (i !== 41) attendance.push(`${id},${name},${absent},${DAYS}`);
  }
  return [
    { name: "made-up-grades.csv", text: grades.join("\n") + "\n" },
    { name: "made-up-attendance.csv", text: attendance.join("\n") + "\n" },
  ];
}
