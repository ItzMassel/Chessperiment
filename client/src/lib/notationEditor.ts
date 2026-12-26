/*
# Text editing for the move notation

The notation field is a plain text field holding e.g.  run(1,1)n;sym(jump(2,1))
and, wrapped around a move, the modifier sym(.
x, y and the count can also use a variable of the piece (made in the advanced piece editor):
run(reach,1)n  run(1,-reach)  run(1,0)2+reach  - "name" is its value, "2+name" two more than it.
Moves can be chained with "+": run(1,0)n+jump(1,1) first slides like a rook, then steps like a king.
Every part is optional (the piece may stop after any part) and a chain can have any number of parts.
These are pure functions so they can be tested without a browser:

  applyKey      what a keypad key does at the caret
  deleteToken   what del / Backspace does (removes a whole part like "jump(", not one letter)
  parseNotation text -> moves, or the reason it is not valid
  formatMoves   moves -> text
*/
import type { Amount, Count, Move } from "@/engine/vectorNotation";

export type FeedbackKey =
  | "chooseKind"
  | "needNumber"
  | "nOnlyCount"
  | "symAtStart"
  | "modifierTwice"
  | "minusPosition"
  | "finishBeforeNext"
  | "countDone"
  | "zeroZero"
  | "countMin";

export type KeyResult = { value: string; caret: number } | { error: FeedbackKey };
export type ParseResult =
  | { moves: Move[] }
  | { error: FeedbackKey | "syntax"; segment?: string };

/** A number or variable as typed: 3, name, -name, 2+name, 2-name. */
function formatAmount(amount: Amount | "n"): string {
  if (typeof amount === "number" || amount === "n") return String(amount);
  const minus = amount.sign === -1;
  if (amount.base) return `${amount.base}${minus ? "-" : "+"}${amount.variable}`;
  return `${minus ? "-" : ""}${amount.variable}`;
}

/** The count as typed: 3, n, name, or 2+name. */
function formatCount(count: Count | undefined): string {
  return count === undefined ? "" : formatAmount(count);
}

/** Modifiers in the order they are written, outermost first. */
const MODIFIERS = ["sym"] as const;
type Modifier = (typeof MODIFIERS)[number];

function modifiersOf(move: Move): Modifier[] {
  return MODIFIERS.filter(() => move.modifier === "sym");
}

function formatPart(m: Move): string {
  const mods = modifiersOf(m);
  return `${mods.map((mod) => `${mod}(`).join("")}${m.kind}(${formatAmount(m.x)},${formatAmount(m.y)})${formatCount(m.count)}${")".repeat(mods.length)}`;
}

/** Chained moves are joined with "+": run(1,0)n+jump(1,1) */
export function formatMoves(moves: Move[]): string {
  return moves.map((m) => [m, ...(m.then ?? [])].map(formatPart).join("+")).join(";");
}

/** A "+" that joins two chained moves: the next part starts with sym( run( or jump(. (A "+" inside a count, like 2+name, is not one.) */
const CHAIN_SPLIT = /\+(?=(?:sym\(|run\(|jump\())/;

/** Where the move being typed starts: after the last ";" or the last "+" that chains moves. */
function currentPartStart(value: string): number {
  let cut = value.lastIndexOf(";") + 1;
  const rest = value.slice(cut);
  const re = new RegExp(CHAIN_SPLIT.source, "g");
  for (const m of rest.matchAll(re)) cut = value.lastIndexOf(";") + 1 + (m.index ?? 0) + 1;
  // a trailing "+" right after a finished part also starts the next one
  if (value.length > cut && value.endsWith("+") && /\)(?:\d+|n|[A-Za-z_]\w*)?\+$|\)\+$/.test(value) && cut < value.length - 1) {
    cut = value.length;
  }
  return cut;
}

// --- reading --------------------------------------------------------------------

const NAME = String.raw`[A-Za-z_]\w*`;
// x and y: a number, a variable (optionally negated), or a number plus / minus a variable
const COORD = String.raw`-?\d+[+-]${NAME}|-?${NAME}|-?\d+`;
// A count is digits, n (unlimited), or [digits+]name for "that much plus the variable"
const COUNT = String.raw`\d+|n(?!\w)|(?:\d+\+)?${NAME}`;
const MOVE = new RegExp(String.raw`^((?:(?:sym)\()*)(run|jump)\((${COORD}),(${COORD})\)(${COUNT})?(\)*)$`);

export function parseNotation(value: string): ParseResult {
  const moves: Move[] = [];
  for (const raw of value.split(";")) {
    const segment = raw.replace(/\s+/g, "");
    if (segment === "") continue;

    const parts: Move[] = [];
    for (const text of segment.split(CHAIN_SPLIT)) {
      const part = parsePart(text);
      if ("error" in part) return part.error === "syntax" ? { error: "syntax", segment } : part;
      parts.push(part.move);
    }
    const [head, ...then] = parts;
    moves.push(then.length > 0 ? { ...head, then } : head);
  }
  return { moves };
}

function parsePart(segment: string): { move: Move } | { error: FeedbackKey | "syntax" } {
  const match = MOVE.exec(segment);
  if (!match) return { error: "syntax" };

  const [, prefix, kind, xText, yText, countText, closers] = match;
  const mods = [...prefix.matchAll(/(sym)\(/g)].map((m) => m[1] as Modifier);
  // A closing ")" only belongs there when it closes a modifier that was opened, and each modifier is used once
  if (closers.length > mods.length || new Set(mods).size !== mods.length) return { error: "syntax" };

  const x = parseAmount(xText);
  const y = parseAmount(yText);
  if (x === 0 && y === 0) return { error: "zeroZero" };
  if (countText === "0") return { error: "countMin" };

  const move: Move = { kind, x, y };
  if (countText) move.count = parseCount(countText);
  if (mods.includes("sym")) move.modifier = "sym";
  return { move };
}

function parseAmount(text: string): Amount {
  if (/^-?\d+$/.test(text)) return Number(text);
  const withBase = /^(-?\d+)([+-])(.+)$/.exec(text);
  if (withBase) {
    const amount: Amount = { base: Number(withBase[1]), variable: withBase[3] };
    if (withBase[2] === "-") amount.sign = -1;
    return amount;
  }
  return text.startsWith("-") ? { base: 0, variable: text.slice(1), sign: -1 } : { base: 0, variable: text };
}

function parseCount(text: string): Count {
  return text === "n" ? "n" : parseAmount(text);
}

// --- keypad ---------------------------------------------------------------------

const insert = (value: string, start: number, end: number, text: string): KeyResult => ({
  value: value.slice(0, start) + text + value.slice(end),
  caret: start + text.length,
});

// States of the move that is being typed at the end of the text
const PREFIX = String.raw`(?:(?:sym)\()*`;
const OPEN_MODIFIERS = /^(?:(?:sym)\()+$/;
const OPEN_KIND = new RegExp(String.raw`^${PREFIX}(?:run|jump)\($`);
const MINUS_X = new RegExp(String.raw`^${PREFIX}(?:run|jump)\(-$`);
const AFTER_X = new RegExp(String.raw`^${PREFIX}(?:run|jump)\((${COORD}),$`);
const MINUS_Y = new RegExp(String.raw`^${PREFIX}(?:run|jump)\((?:${COORD}),-$`);
const AFTER_Y = new RegExp(String.raw`^${PREFIX}(?:run|jump)\((?:${COORD}),(?:${COORD})\)$`);
const AFTER_COUNT = new RegExp(String.raw`^${PREFIX}(?:run|jump)\((?:${COORD}),(?:${COORD})\)(${COUNT})$`);

/** Closes parentheses that sym( left open, so a finished move can be followed by ";". */
const closeOpen = (segment: string) => {
  const opens = (segment.match(/\(/g) ?? []).length;
  const closes = (segment.match(/\)/g) ?? []).length;
  return segment + ")".repeat(Math.max(0, opens - closes));
};

/**
 * What a keypad key does at the caret.
 * - At the end of the text it guides you through run(x,y)count and adds the punctuation.
 * - With a selection, or with the caret inside the text, it just replaces / inserts the key,
 *   so you can swap a single digit or word without anything else moving.
 */
export function applyKey(value: string, start: number, end: number, key: string | number): KeyResult {
  const label = String(key);
  if (start !== end || start < value.length) return insert(value, start, end, label);

  const cut = currentPartStart(value);
  const head = value.slice(0, cut);
  const segment = value.slice(cut);
  const done = (next: string): KeyResult => ({ value: head + next, caret: (head + next).length });

  const complete = AFTER_Y.test(segment) || AFTER_COUNT.test(segment);
  const known =
    segment === "" || OPEN_MODIFIERS.test(segment) || OPEN_KIND.test(segment) || AFTER_X.test(segment) || complete ||
    MINUS_X.test(segment) || MINUS_Y.test(segment);
  // Text typed by hand that does not fit any step: behave like a normal text field
  if (!known) return insert(value, start, end, label);

  // Starting the next move right after a finished one separates them with ";"
  const startOfNext = (text: string): KeyResult => {
    const next = closeOpen(segment) + ";" + text;
    return { value: head + next, caret: (head + next).length };
  };

  if (label === "run" || label === "jump") {
    if (segment === "") return done(`${label}(`);
    if (OPEN_MODIFIERS.test(segment)) return done(`${segment}${label}(`);
    if (complete) return startOfNext(`${label}(`);
    return { error: "needNumber" };
  }

  if (label === "sym") {
    if (segment === "") return done(`${label}(`);
    if (OPEN_MODIFIERS.test(segment)) {
      return segment.includes(`${label}(`) ? { error: "modifierTwice" } : done(`${segment}${label}(`);
    }
    if (complete) return startOfNext(`${label}(`);
    return { error: "symAtStart" };
  }

  if (label === "-") {
    // A minus goes in front of x or y
    if (OPEN_KIND.test(segment) || AFTER_X.test(segment)) return done(segment + "-");
    return { error: "minusPosition" };
  }

  if (/^\d$/.test(label)) {
    if (segment === "" || OPEN_MODIFIERS.test(segment)) return { error: "chooseKind" };
    if (OPEN_KIND.test(segment) || MINUS_X.test(segment)) return done(`${segment}${label},`);
    if (MINUS_Y.test(segment)) return done(`${segment}${label})`);
    const x = AFTER_X.exec(segment);
    if (x) {
      if (Number(x[1]) === 0 && label === "0") return { error: "zeroZero" };
      return done(`${segment}${label})`);
    }
    if (AFTER_Y.test(segment)) {
      if (label === "0") return { error: "countMin" };
      return done(segment + label);
    }
    // count: more digits are fine (12), but nothing after "n" or after a variable name
    const count = AFTER_COUNT.exec(segment)?.[1];
    return count !== undefined && /^\d+$/.test(count) ? done(segment + label) : { error: "countDone" };
  }

  if (label === "n") {
    if (AFTER_Y.test(segment)) return done(segment + "n");
    return complete ? { error: "countDone" } : { error: "nOnlyCount" };
  }

  if (label === "+") {
    // Chains the next move onto this one: run(1,0)n+jump(1,1)
    if (!complete) return { error: "finishBeforeNext" };
    return done(closeOpen(segment) + "+");
  }

  if (label === ";") {
    if (!complete) return { error: "finishBeforeNext" };
    return { value: head + closeOpen(segment) + ";", caret: (head + closeOpen(segment) + ";").length };
  }

  return insert(value, start, end, label);
}

/**
 * What a variable tile does at the caret: puts the name where the next value goes
 * (x, then y, then the count). Anywhere else it simply inserts the name.
 */
export function applyVariable(value: string, start: number, end: number, name: string): KeyResult {
  if (start !== end || start < value.length) return insert(value, start, end, name);

  const cut = currentPartStart(value);
  const head = value.slice(0, cut);
  const segment = value.slice(cut);
  const done = (next: string): KeyResult => ({ value: head + next, caret: (head + next).length });

  if (segment === "" || OPEN_MODIFIERS.test(segment)) return { error: "chooseKind" };
  if (OPEN_KIND.test(segment) || MINUS_X.test(segment)) return done(`${segment}${name},`);
  if (AFTER_X.test(segment) || MINUS_Y.test(segment)) return done(`${segment}${name})`);
  if (AFTER_Y.test(segment)) return done(segment + name);
  // after a number count (3) the variable is added to it: 3+name
  const count = AFTER_COUNT.exec(segment)?.[1];
  if (count !== undefined) return /^\d+$/.test(count) ? done(`${segment}+${name}`) : { error: "countDone" };
  return insert(value, start, end, name);
}

/**
 * The word or number at the caret, used for double-click.
 * (A browser would select "2,1" as one word, which would replace x and y together.)
 */
export function tokenAt(value: string, index: number): { start: number; end: number } | null {
  const tokens = [...value.matchAll(/[A-Za-z_]\w*|-?\d+/g)].map((m) => ({
    start: m.index ?? 0,
    end: (m.index ?? 0) + m[0].length,
  }));
  return tokens.find((t) => index >= t.start && index < t.end) ?? tokens.find((t) => t.end === index) ?? null;
}

// --- delete ---------------------------------------------------------------------

/**
 * Deletes the selection, or the whole part in front of the caret:
 *   "jump(" "sym(" "1," "1)" "n" "12" or a single character.
 * Repeated presses at the end of  run(1,1)n  give  run(1,1)  run(1,  run(  and an empty field.
 */
export function deleteToken(value: string, start: number, end: number): { value: string; caret: number } {
  if (start !== end) return { value: value.slice(0, start) + value.slice(end), caret: start };
  if (start === 0) return { value, caret: 0 };

  const before = value.slice(0, start);
  let after = value.slice(start);
  let removed = 1;

  const part = /(?:run|jump|sym)\($/.exec(before);
  if (part) {
    removed = part[0].length;
    // an empty pair sym(|) or run(|) loses its closing parenthesis too
    if (after.startsWith(")")) after = after.slice(1);
  } else {
    const pattern = [
      new RegExp(String.raw`(?:${COORD})[,)]$`),
      new RegExp(String.raw`(?:\d+\+)?${NAME}$`),
      /-?\d+$/,
      /\s+$/,
    ]
      .map((p) => p.exec(before))
      .find(Boolean);
    if (pattern) removed = pattern[0].length;
  }

  const next = before.slice(0, before.length - removed);
  return { value: next + after, caret: next.length };
}
