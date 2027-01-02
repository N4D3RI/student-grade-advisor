// A password for the saved work file, with the browser's own encryption. The key is made from the password with
// PBKDF2 and SHA-256, in the 600,000 rounds the OWASP guide on passwords asks for. AES-GCM then hides everything
// in the file, and notices when any of it was changed. Without the password nobody can open it, this site included.

import { FileProblem } from "./csv.js";

const FORMAT = "student-grade-advisor-locked";
const VERSION = 1;
const ROUNDS = 600000;
const MOST_ROUNDS = 10 * ROUNDS; // a damaged file must not keep the browser busy for minutes
export const SHORTEST = 12;

// The browser leaves it out when a school serves its copy over plain http.
export const canLock = () => Boolean(globalThis.crypto?.subtle);

const utf8 = (text) => new TextEncoder().encode(text);
const through = async (bytes, step) => new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(step)).arrayBuffer());

function toBase64(bytes) {
  let text = "";
  for (let i = 0; i < bytes.length; i += 32768) text += String.fromCharCode(...bytes.subarray(i, i + 32768));
  return btoa(text);
}
const fromBase64 = (text) => Uint8Array.from(atob(text), (c) => c.charCodeAt(0));

async function makeKey(password, salt, rounds) {
  // Another computer may type the same accented letter as two characters. NFKC makes them one again.
  const typed = await crypto.subtle.importKey("raw", utf8(password.normalize("NFKC")), "PBKDF2", false, ["deriveKey"]);
  return crypto.subtle.deriveKey({ name: "PBKDF2", hash: "SHA-256", salt, iterations: rounds }, typed, { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
}

// What the page keeps to save again without asking: the key, which cannot be read out, and never the password.
export async function newLock(password) {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  return { key: await makeKey(password, salt, ROUNDS), salt, rounds: ROUNDS };
}

export async function lockText(text, { key, salt, rounds }) {
  // The same key must never meet the same starting value twice.
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const small = await through(utf8(text), new CompressionStream("gzip"));
  const data = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, small));
  const about = "Saved work from the Student Grade Advisor, protected with a password. Open it on the site.";
  return JSON.stringify({ format: FORMAT, formatVersion: VERSION, about, rounds, salt: toBase64(salt), iv: toBase64(iv), data: toBase64(data) });
}

// The parts of a file with a password, or null for any other file.
export function readLocked(text) {
  if (!text.slice(0, 200).includes(`"${FORMAT}"`)) return null;
  const damaged = () => new FileProblem("This saved work file is damaged and could not be opened.");
  let file;
  try {
    file = JSON.parse(text);
  } catch {
    throw damaged();
  }
  if (file?.format !== FORMAT) return null;
  if (file.formatVersion !== VERSION) throw new FileProblem("This work file was saved by a different version of the site and cannot be opened here.");
  const { rounds, salt, iv, data } = file;
  if (!Number.isInteger(rounds) || rounds < 1 || rounds > MOST_ROUNDS || [salt, iv, data].some((v) => typeof v !== "string")) throw damaged();
  try {
    return { rounds, salt: fromBase64(salt), iv: fromBase64(iv), data: fromBase64(data) };
  } catch {
    throw damaged();
  }
}

// Returns the text that was saved and the lock to save it with again.
export async function unlock({ rounds, salt, iv, data }, password) {
  const key = await makeKey(password, salt, rounds);
  let small;
  try {
    small = await crypto.subtle.decrypt({ name: "AES-GCM", iv }, key, data);
  } catch {
    throw new FileProblem("That password does not open this file. Check capital letters and try again.");
  }
  return { text: new TextDecoder().decode(await through(small, new DecompressionStream("gzip"))), lock: { key, salt, rounds } };
}
