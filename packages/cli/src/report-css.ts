// The report's one stylesheet, written beside the page. System fonts, no external request, no script.
// Colours are chosen for AA contrast in light and dark and give way to the user's own colours in forced
// colours mode. Status is always in words, never colour alone. The scroll region around a table is
// focusable and shows a focus ring (WCAG 2.1.1, 2.4.7); nothing moves, so reduced motion needs nothing.
// Table cells may break anywhere, so a four-column table fits 320 px and nothing is clipped by the scroll region (axe cannot
// read the colour of a clipped cell and reports it as incomplete).
export const REPORT_CSS = `:root {
  color-scheme: light dark;
  --ss-report-bg: #ffffff;
  --ss-report-fg: #1a1a1a;
  --ss-report-line: #6b6b6b;
  --ss-report-focus: #0b57d0;
}
@media (prefers-color-scheme: dark) {
  :root {
    --ss-report-bg: #141414;
    --ss-report-fg: #f1f1f1;
    --ss-report-line: #9a9a9a;
    --ss-report-focus: #8ab4f8;
  }
}
html { font-size: 100%; }
body {
  margin: 0;
  background: var(--ss-report-bg);
  color: var(--ss-report-fg);
  font-family: system-ui, -apple-system, "Segoe UI", Roboto, sans-serif;
  line-height: 1.5;
}
main { max-width: 60rem; margin: 0 auto; padding: 1rem; }
h1 { font-size: 1.75rem; line-height: 1.25; }
h2 { font-size: 1.35rem; line-height: 1.3; margin-top: 2rem; }
p, li, dd, dt { overflow-wrap: anywhere; }
dl { display: grid; grid-template-columns: max-content 1fr; gap: 0.25rem 1rem; }
dt { font-weight: 700; }
dd { margin: 0; }
@media (max-width: 40rem) { dl { grid-template-columns: 1fr; } }
.scroll { overflow-x: auto; margin: 1rem 0; }
.scroll:focus-visible { outline: 3px solid var(--ss-report-focus); outline-offset: 2px; }
table { border-collapse: collapse; width: 100%; }
caption { text-align: left; font-weight: 700; padding: 0.5rem 0; }
th, td { border: 1px solid var(--ss-report-line); padding: 0.5rem 0.75rem; text-align: left; vertical-align: top; overflow-wrap: anywhere; }
thead th { border-bottom-width: 3px; }
@media (forced-colors: active) {
  .scroll:focus-visible { outline-color: Highlight; }
  th, td { border-color: CanvasText; }
}
`;
