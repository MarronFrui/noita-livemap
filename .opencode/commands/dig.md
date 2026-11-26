---
description: Start one RE dig following the campaign protocol (AGENTS.md charter)
---

You are entering dig mode for: $ARGUMENTS

Live repo state (this shell block, not handovers):

!`git log --oneline -3 && git status --short && (git config core.hooksPath || echo "(hooksPath unset — run: git config core.hooksPath .githooks)") && echo "--- open issues:" && grep -n "^- \[ \] \*\*I[0-9]" src/research/ISSUES.md | sed 's/(opened.*//' && echo "--- registry positions (head entry → next dig $(( $(grep -oE "\\([0-9]+\\) — dig #[0-9]+" src/research/ABOUT_MATH.md | tail -1 | grep -oE "[0-9]+$") + 1 )):" && grep -oE "\\([0-9]+\\) — dig #[0-9]+" src/research/ABOUT_MATH.md | tail -1`

Protocol — every step is mandatory; if you cannot complete one, stop the
dig and report why instead of improvising (rules = AGENTS.md charter):

1. Read `SESSION_CONTEXT.md` (context loader) → the charter in AGENTS.md
   → the target issue + its rows in ISSUES.md §A. State the dig number
   (head entry + 1), the ONE question it answers, and — THE ANTI-LOOP
   GUARD (charter) — the NEW evidence it seeks (an unread byte window /
   new data / new instrument / named overturning evidence). If no NEW
   evidence exists, STOP: it is a repeat dig; move to the next queue
   item.
2. **Predict-then-read**: write your expected law in 1–2 sentences
   BEFORE opening the disasm; label agree/refute after.
3. **Full-window extraction**: dated-extract every enclosing
   function prologue→ret into `src/research/extractions/` — by default
   `src/research/scripts/re-ghidra.sh asm src/research/extractions/ghidra-full <va,...>`
   (whole min..max span, gap-filled; I73) or REA `analyze_function`, NOT
   a hand-picked objdump window — and add a manifest row (the cite gate
   `npm run re:cites` refuses partial windows) (file, VA range, tool, exe md5 = C13). Re-derive EVERY number
   this session; a prior cite is a search hint, not evidence.
4. Derive the law; port it. Stream/budget laws get COUNT tests (0/1/N +
   the skip path). Register each new PE constant (CONSTANTS.md)
   before use. A surprise in the port = re-read the bytes, never
   accommodate it in code.
5. **A-register maintenance:** if the dig touched D-row lanes (ISSUES
   §A), the dig must end with fewer D-rows than it began with — or
   state exactly which remain and why (then the dig re-opens scope).
6. Gates (`/verify` battery): npm test green (oracle bars ran, not
   skipped); C97 v2 bit-identical unless the default render observably
   changed (cache rev review then). Report deltas vs the registry
   baselines — never vs chat memory.
7. Docs, same commit (amend in place; a superseded line is DELETED, not
   annotated — AGENTS.md Synthesis law): ABOUT_MATH §6 entry
   (dated), CONSTANTS, ISSUES (§A rows if touched + open/close),
   VERIFIED (§8 elimination row if a canon claim died + §12's state if
   it changed), the method charter (AGENTS.md) if the dig exposed
   a process failure.
8. Commit `dig #N: <one-line finding>`, tree ends clean, and refresh
   `SESSION_CONTEXT.md` (the loader) before finishing. Report: the
   finding, deltas, D-rows remaining on the touched lanes, and the next
   queue item per VERIFIED §9.
