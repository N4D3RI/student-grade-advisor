// The password for the work file. Every name here is made up.
import assert from "node:assert/strict";
import test from "node:test";

import { readTable } from "../js/columns.js";
import { lockText, newLock, readLocked, unlock } from "../js/lock.js";
import { fromWorkFile, toWorkFile } from "../js/records.js";
import { buildRoster } from "../js/roster.js";

const WORDS = "river lamp orange bus";
const TEXT = JSON.stringify({ format: "student-grade-advisor-work", roster: [{ name: "Ana Núñez", note: "Talked with the family 👍" }], filler: "B+ ".repeat(50000) });
const lock = await newLock(WORDS);
const saved = await lockText(TEXT, lock);

test("password: the file opens with it and shows nothing without it", async () => {
  const opened = await unlock(readLocked(saved), WORDS);
  assert.equal(opened.text, TEXT);
  assert.doesNotMatch(saved, /Ana|family|roster|river/);
  assert.match(saved, /protected with a password/, "someone who finds the file can tell what it is");
  assert.ok(saved.length < TEXT.length / 50, "and it is packed");
  // Saved again with what the page kept, it still opens with the same password.
  assert.equal((await unlock(readLocked(await lockText("later", opened.lock)), WORDS)).text, "later");
});

test("password: a wrong one is refused, however close", async () => {
  for (const wrong of ["River lamp orange bus", `${WORDS} `, ""]) await assert.rejects(unlock(readLocked(saved), wrong), /does not open this file/);
});

test("password: the same letters typed on another computer", async () => {
  const text = await lockText("x", await newLock("caf\u00e9 con leche 12"));
  assert.equal((await unlock(readLocked(text), "cafe\u0301 con leche 12")).text, "x");
});

test("password: two saves never look alike", async () => {
  const [a, b] = [JSON.parse(saved), JSON.parse(await lockText(TEXT, lock))];
  assert.equal(a.salt, b.salt);
  assert.notEqual(a.iv, b.iv);
  assert.notEqual(a.data.slice(0, 40), b.data.slice(0, 40));
  assert.notEqual(JSON.parse(await lockText("x", await newLock(WORDS))).salt, a.salt, "the same password gives another key in another file");
});

test("password: the key cannot be read out of the page", async () => {
  assert.equal(lock.key.extractable, false);
  await assert.rejects(crypto.subtle.exportKey("raw", lock.key));
});

test("password: a changed or damaged file does not open", async () => {
  const change = (more) => JSON.stringify({ ...JSON.parse(saved), ...more });
  const { data, rounds } = JSON.parse(saved);
  assert.equal(rounds, 600000);
  const flipped = (data[100] === "A" ? "B" : "A");
  await assert.rejects(unlock(readLocked(change({ data: data.slice(0, 100) + flipped + data.slice(101) })), WORDS), /does not open/);
  await assert.rejects(unlock(readLocked(change({ rounds: 1000 })), WORDS), /does not open/);
  for (const bad of [{ rounds: 1e9 }, { rounds: 0 }, { rounds: "600000" }, { data: "%" }, { salt: null }]) assert.throws(() => readLocked(change(bad)), /damaged/, JSON.stringify(bad));
  assert.throws(() => readLocked(saved.slice(0, -5)), /damaged/);
  assert.throws(() => readLocked(change({ formatVersion: 2 })), /different version/);
});

test("password: other files are not taken for one that has it", () => {
  assert.equal(readLocked(TEXT), null);
  assert.equal(readLocked("ID,Name\n1,Ana"), null);
  assert.equal(readLocked(JSON.stringify({ format: "other", about: "student-grade-advisor-locked" })), null);
});

test("password: a counselor who wants none is not asked again", () => {
  const settings = { term: "Fall 2026", termStarts: "", termEnds: "", recordsDate: "2026-11-20", passingMark: 60, schoolDays: null, absentCodes: {} };
  const roster = buildRoster([readTable("marks.csv", "ID,Name,Course,Score\n1,Ana,Art,50")], settings);
  const save = (state) => toWorkFile({ roster, records: [], sample: false, perWeek: 10, ...state });
  const again = (state) => fromWorkFile(save(state)).lock;
  assert.equal(again({ lock: null }), null);
  assert.equal(again({}), undefined);
  assert.doesNotMatch(save({ lock }), /withoutPassword|salt/, "the key never goes into the file");
});
