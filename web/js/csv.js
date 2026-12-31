// Turns the bytes of an exported file into rows of text. No outside libraries.

export class FileProblem extends Error {}

export function decode(bytes) {
  if (bytes[0] === 0xd0 && bytes[1] === 0xcf) {
    throw new FileProblem("This is an older Excel file, or one with a password. In Excel, choose File, Save As, and pick Excel Workbook (.xlsx) or CSV without a password. Then open that file here.");
  }
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder("utf-16le").decode(bytes);
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder("utf-16be").decode(bytes);
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    // Older Windows exports. Without this, names such as José are garbled.
    return new TextDecoder("windows-1252").decode(bytes);
  }
}

function guessDelimiter(text) {
  const counts = { ",": 0, ";": 0, "\t": 0 };
  let quoted = false;
  let lines = 0;
  for (const c of text) {
    if (c === '"') quoted = !quoted;
    else if (!quoted && c in counts) counts[c]++;
    else if (!quoted && c === "\n" && ++lines === 10) break;
  }
  return Object.keys(counts).reduce((a, b) => (counts[b] > counts[a] ? b : a));
}

// Some systems call a web page with a table in it an Excel file.
const isPage = (text) => /^\s*<(!doctype html|html|head|body|meta|style|table)\b/i.test(text);
function parsePage(text) {
  const inside = (html, tags) => Array.from(html.matchAll(new RegExp(`<(${tags})\\b[^>]*>([\\s\\S]*?)(?=</?(?:${tags}|tr|table)\\b|$)`, "gi")), (m) => m[2]);
  const plain = (html) => html.replace(/<[^>]*>/g, " ").replace(/&nbsp;|&#160;/gi, " ").replace(/&lt;/gi, "<").replace(/&gt;/gi, ">").replace(/&quot;/gi, '"').replace(/&#0?39;|&apos;/gi, "'").replace(/&amp;/gi, "&").replace(/\s+/g, " ").trim();
  const rows = Array.from(text.matchAll(/<tr\b[^>]*>([\s\S]*?)(?=<\/?tr\b|<\/table\b|$)/gi), (m, i) => ({ line: i + 1, cells: inside(m[1], "td|th").map(plain) }));
  return rows.filter((r) => r.cells.some(Boolean));
}

// Returns [{ line, cells }]. `line` is the line in the file where the row starts.
export function parseCsv(input) {
  const text = input.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n");
  if (isPage(text)) return parsePage(text);
  const delimiter = guessDelimiter(text);
  const rows = [];
  let cells = [];
  let cell = "";
  let quoted = false;
  let line = 1;
  let start = 1;

  const endRow = () => {
    cells.push(cell.trim());
    if (cells.some((c) => c !== "")) rows.push({ line: start, cells });
    cells = [];
    cell = "";
  };

  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === "\n") line++;
    if (quoted) {
      if (c !== '"') cell += c;
      else if (text[i + 1] === '"') {
        cell += '"';
        i++;
      } else quoted = false;
    } else if (c === '"' && cell.trim() === "") {
      cell = "";
      quoted = true;
    } else if (c === delimiter) {
      cells.push(cell.trim());
      cell = "";
    } else if (c === "\n") {
      endRow();
      start = line;
    } else cell += c;
  }
  if (quoted) {
    throw new FileProblem(`A quotation mark that opens in the row starting on line ${start} is never closed. Export the file again and retry.`);
  }
  endRow();
  return rows;
}
