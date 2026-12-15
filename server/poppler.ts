import { execFileSync } from 'node:child_process';
import { HttpError } from './lib/httpError';

// PDF circular scanning shells out to pdftoppm (poppler). It's only reached for
// PDF uploads — image upload, Flipp fetch, and the no-circular path never touch
// it. This module lets the rest of the app degrade gracefully when poppler
// isn't installed: the UI hides PDF upload, and a PDF that slips through fails
// with a readable 422 instead of an opaque ENOENT from execFileSync.
//
// Mirrors the server/geminiErrors.ts shape — a small, pure-ish module imported
// by both the server and the shared scan-circular.ts CLI script.

let cached: boolean | undefined;

// Probe once per process whether pdftoppm is on PATH. Cached because the answer
// can't change within a run. Any failure (ENOENT, non-zero exit) means "no
// usable poppler" — this must never throw.
export function hasPoppler(): boolean {
  if (cached === undefined) {
    try {
      execFileSync('pdftoppm', ['-v'], { stdio: 'ignore' });
      cached = true;
    } catch {
      cached = false;
    }
  }
  return cached;
}

// Pure: a readable 422, sent by the server error middleware and printed by the CLI.
export function popplerRequiredError(): Error {
  return new HttpError(
    422,
    "Reading PDFs needs a tool called poppler, which isn't installed on this computer. " +
      'Upload a JPG or PNG instead, or install poppler.'
  );
}
