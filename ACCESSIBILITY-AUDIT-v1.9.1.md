# Accessibility audit — v1.9.1 (static checks only)

## Scope
Reviewed the four shipped HTML documents: landing, student, teacher and administrator portals, plus the shared stylesheet and key dynamic status/modal containers. This is a source-level smoke audit, not a WCAG conformance certification.

## Passed static checks
- All four documents declare `lang="en"` and a responsive viewport.
- 125 static form controls across the student, teacher and administrator pages are nested in labels or otherwise explicitly named.
- 54 static buttons have visible text labels.
- No static `<img>` elements are present; therefore no static image is missing alternative text.
- Shared stylesheet defines `:focus-visible` outlines.
- Shared stylesheet respects `prefers-reduced-motion: reduce`.
- Student PDF reader declares a modal dialog, modal state and labelled title.
- Student risk summary, teacher discussion updates and toast/status areas use polite live-region semantics.
- Existing UI tests check that dynamic student workflow rendering uses text nodes and does not introduce unsafe HTML sinks.

## Not verified
- Browser accessibility tree and keyboard-only end-to-end flows.
- Screen-reader testing (NVDA, JAWS, VoiceOver or TalkBack).
- WCAG 2.2 AA contrast, zoom/reflow, focus order, focus trapping/restoration and target-size conformance across all dynamic states.
- Axe/Lighthouse automated browser audit. Browser automation dependencies were not available, and the installed Chromium headless process timed out without rendering a DOM in this environment.
- Full accessibility review of content created dynamically in JavaScript after API responses.

## Result
Static checks pass. Formal accessibility audit remains OPEN; do not claim WCAG 2.2 AA conformance based on this report.
