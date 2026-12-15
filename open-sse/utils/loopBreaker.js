// Streaming repetition-loop breaker.
//
// Detects a model stuck emitting the same fragment forever ("Emit." over and
// over) while it streams, so the gateway can stop the repetition instead of
// burning upstream quota indefinitely. Purely textual detection, zero I/O, and
// fail-open by design: any error suppresses the trip and the stream continues
// untouched, same contract as rtk/.
//
// Two detectors:
//   1. segment — the same non-empty trimmed line happens MAX_SEGMENT_REPEATS
//      times consecutively. Matches the classic "Emit.\n\nEmit.\n\n..." case.
//      Whitespace-only lines never count, so blank-line spacing cannot inflate
//      the run.
//   2. periodic — no newline ever arrives and the accumulated tail collapses
//      into ≥ MIN_UNITS consecutive copies of one short unit ("Emit.Emit."
//      with no separators). Units must contain at least one letter/number so
//      markdown rules ("-----"), fences ("****") or indentation runs cannot
//      false-trip; visible repeated markdown must therefore differ, which such
//      decorations are.
//
// The tail buffer is capped, so an unbounded single-line degenerate stream
// cannot grow the guard's memory.
import {
  STREAM_LOOP_BREAK_ENABLED,
  STREAM_LOOP_MAX_SEGMENT_REPEATS,
  STREAM_LOOP_PERIOD_MIN_UNITS,
  STREAM_LOOP_PERIOD_MAX_UNIT,
} from "../config/runtimeConfig.js";

// Whitespace collapsed; the tail the periodic detector ever needs to inspect.
const PERIOD_WINDOW = 256;
// A repeating unit must carry at least one letter/number (excludes "-----",
// "****", "...." runs).
const PERIOD_UNIT_MIN_LEN = 2;
// A periodic trip must span at least this many characters of pure repetition.
const PERIOD_MIN_TOTAL_BYTES = 24;
// Unbounded tails (no-newline streams) are truncated to this; only the final
// PERIOD_WINDOW chars matter for detection.
const PENDING_HARD_CAP = 4096;
const PENDING_KEEP = 1024;

const WORD_CHAR_RE = /[\p{L}\p{N}]/u;
const LINE_SPLIT_RE = /\r?\n/;

// Count how many times the string ends with unit consecutive copies back.
function countTrailingRepeats(text, unit) {
  const unitLen = unit.length;
  let count = 0;
  for (let idx = text.length - unitLen; idx >= 0; idx -= unitLen) {
    if (text.slice(idx, idx + unitLen) !== unit) break;
    count++;
  }
  return count;
}

export function createStreamLoopBreaker() {
  let pendingLine = ""; // unterminated segment (no newline seen yet)
  let segments = [];    // last non-empty trimmed segments, bounded ring
  let tripped = false;

  const checkPeriodic = () => {
    if (pendingLine.length < PERIOD_UNIT_MIN_LEN * STREAM_LOOP_PERIOD_MIN_UNITS) return null;
    const tail = pendingLine.length > PERIOD_WINDOW ? pendingLine.slice(-PERIOD_WINDOW) : pendingLine;
    const norm = tail.replace(/\s+/g, " ");
    const maxUnit = Math.min(STREAM_LOOP_PERIOD_MAX_UNIT, Math.floor(norm.length / STREAM_LOOP_PERIOD_MIN_UNITS));
    // Scan long units first so "Emit. " wins over overlapping "mit. ",
    // "it.Em", ... rotations.
    for (let unitLen = maxUnit; unitLen >= PERIOD_UNIT_MIN_LEN; unitLen--) {
      const unit = norm.slice(norm.length - unitLen);
      if (/\s/.test(unit)) continue;
      if (!WORD_CHAR_RE.test(unit)) continue;
      const repeats = countTrailingRepeats(norm, unit);
      if (repeats >= STREAM_LOOP_PERIOD_MIN_UNITS && repeats * unitLen >= PERIOD_MIN_TOTAL_BYTES) {
        return { kind: "periodic", unit, repeats };
      }
    }
    return null;
  };

  return {
    /**
     * Feed one content delta. Returns a trip descriptor when a loop is
     * detected (exactly once), otherwise null.
     */
    push(text) {
      if (tripped || !STREAM_LOOP_BREAK_ENABLED) return null;
      try {
        if (typeof text !== "string" || !text) return null;
        pendingLine += text;

        const parts = pendingLine.split(LINE_SPLIT_RE);
        pendingLine = parts.pop() || "";
        for (const fragment of parts) {
          const segment = fragment.trim();
          if (!segment) continue;
          // Decoration-only lines (markdown rules, dots leaders) may repeat
          // legitimately; only text with a letter/number counts as a repeated
          // unit.
          if (!WORD_CHAR_RE.test(segment)) continue;
          segments.push(segment);
          if (segments.length > STREAM_LOOP_MAX_SEGMENT_REPEATS) segments.shift();
          if (segments.length === STREAM_LOOP_MAX_SEGMENT_REPEATS &&
              segments.every((s) => s === segments[segments.length - 1])) {
            tripped = true;
            const unit = segments[segments.length - 1];
            segments = [];
            pendingLine = "";
            return { kind: "segment", unit, repeats: STREAM_LOOP_MAX_SEGMENT_REPEATS };
          }
        }

        const periodic = checkPeriodic();
        if (periodic) {
          tripped = true;
          segments = [];
          pendingLine = "";
          return periodic;
        }

        if (pendingLine.length > PENDING_HARD_CAP) {
          pendingLine = pendingLine.slice(-PENDING_KEEP);
        }
        return null;
      } catch {
        return null; // fail-open: never break the stream from the guard
      }
    }
  };
}
