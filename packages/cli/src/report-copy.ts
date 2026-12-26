// The owner report's words, by copy key (R12: no visible text in the HTML builder, only keys).
// `{name}` marks a value the report fills in; `makeTranslate` refuses a key that is missing and a value
// that is not given, so a typo fails a test, not a reader. Wording rules: say what was measured, never
// that anything "is compliant" or "is accessible" (R7); the limits come with the numbers.
export type ReportCopy = Readonly<Record<string, string>>;

export const REPORT_COPY: ReportCopy = {
  'report.lang': 'en',
  'report.title': 'Accessibility evidence for {site}',
  'report.intro':
    'This report lists what automated checks measured on the screens SHAPESHIFT builds for this site and on the site\u2019s own pages. It is evidence, not a verdict: nothing here says the site meets WCAG 2.2 AA.',

  'report.summary.title': 'Summary',
  'report.summary.audit': 'Audit',
  'report.summary.audit.build-static': 'Build checks only. The browser audit has not run, so every screen below counts as not audited.',
  'report.summary.audit.browser-sandbox': 'Every screen was run through the sandbox audit in a browser (axe-core and the analytic checks).',
  'report.summary.catalog': 'Component catalog',
  'report.summary.catalogValue': 'version {version}, hash {hash}',
  'report.summary.screens': 'Screens built',
  'report.summary.passing': 'Screens that passed every check',
  'report.summary.failing': 'Screens that did not pass',
  'report.summary.signed': 'Signed records',
  'report.summary.signed.none': 'None yet. The browser will audit each screen itself before showing it.',
  'report.summary.signed.checked': '{valid} of {total} verify with key {key}; {passing} say pass.',

  'report.classes.title': 'Audits by presentation class',
  'report.classes.caption': 'Screens built and audited for each mode at each reference viewport',
  'report.classes.class': 'Class (mode and viewport)',
  'report.classes.screens': 'Screens',
  'report.classes.pass': 'Passed',
  'report.classes.fail': 'Did not pass',
  'report.classes.note': 'A screen that is identical in two classes is counted in both.',

  'report.failures.title': 'Screens that did not pass',
  'report.failures.none': 'Every screen built passed every check that ran.',
  'report.failures.caption': 'Screens whose audit failed or did not run',
  'report.failures.step': 'Step',
  'report.failures.builds': 'Built for',
  'report.failures.why': 'What failed',
  'report.failures.notRun': 'Not audited',

  'report.floor.title': 'Floor failures on the original pages',
  'report.floor.intro':
    'The floor is the site as it was before SHAPESHIFT. Failures here are the site\u2019s own: SHAPESHIFT does not fix them and does not hide them.',
  'report.floor.notMeasured': 'Not measured. Run the floor scan to list failures on the original pages.',
  'report.floor.scanned': '{pages} pages scanned with {engine} at {viewports}.',
  'report.floor.none': 'The scan found no failing rule on those pages. That does not show the pages are accessible: see the limits below.',
  'report.floor.caption': 'Rules the original pages fail',
  'report.floor.page': 'Page',
  'report.floor.rule': 'Rule',
  'report.floor.impact': 'Impact',
  'report.floor.elements': 'Elements',
  'report.floor.undecided': 'Rules the scan could not decide on {page}, which need a person: {rules}',

  'report.regression.title': 'Regression agents',
  'report.regression.note': 'These are not human outcomes. The agents are deterministic code with a modelled limit. They say how much a layout costs that limit, not what any person would do, and no result here is a claim about people.',
  'report.regression.intro':
    'Four agents walk each screen of the site: a pointer with Gaussian click noise, a head pointer that goes through the product\u2019s own smoothing, magnet and dwell with jitter on both axes, a reader who holds only a few facts between screens, and a reader who goes through the page in order. The search uses their effort to choose between layouts.',
  'report.regression.none': 'The agents have not been run. Run "shapeshift regress" to add their sweep to this report.',
  'report.regression.run': 'Seed {seed}, {niches} layout families (step by viewport by class group by motor-slope bin), {trials} runs per setting.',
  'report.regression.setting': 'Setting',
  'report.regression.completionShaped': 'Completed, shaped layouts',
  'report.regression.completionAa': 'Completed, AA page',
  'report.regression.vsAa': 'Effort ratio against the AA page',
  'report.regression.vsSolver': 'Effort ratio against the solver\u2019s own layout',
  'report.regression.percent': '{n}%',
  'report.regression.caption.pointer': 'Imprecise pointer: effort and completion by click noise',
  'report.regression.caption.head': 'Head pointer: effort and completion by jitter',
  'report.regression.caption.memory': 'Limited memory: effort and completion by facts held between screens',
  'report.regression.caption.reader': 'Sequential reader: stops passed, linear order',
  'report.regression.setting.pointer': '{value} px noise',
  'report.regression.setting.head': '{value} px jitter',
  'report.regression.setting.memory': '{value} facts held',
  'report.regression.setting.reader': 'Linear reading order',
  'report.regression.reading': 'An effort ratio under 1 means the shaped layout costs the modelled agent less than the baseline. Effort is time for the pointers and the memory agent, and stops passed for the reader. Completed means the run finished within a fixed number of attempts per target; the memory agent completes only when it forgets nothing.',
  'report.regression.baselines': 'The AA page is the original screen as one page with targets at the WCAG 2.5.8 minimum size. It is the only baseline here.',

  'report.debt.title': 'Steps and words per screen',
  'report.debt.intro': 'How long the task is in each mode, counted from the shipped screens and the site\u2019s own wording. These are counts of the pages, not a measure of how any person will fare.',
  'report.debt.caption': 'The booking task by mode: screens and words',
  'report.debt.mode': 'Mode',
  'report.debt.screens': 'Screens in the task',
  'report.debt.most': 'Most words on one screen',
  'report.debt.mean': 'Mean words per screen',
  'report.debt.mode.lean': 'Lean',
  'report.debt.mode.large-simple': 'Large and simple',
  'report.debt.mode.one-step': 'One step at a time',
  'report.debt.most.value': '{words} ({step})',
  'report.debt.none': 'Not counted: the plan bodies are missing or do not match this build. Run "shapeshift build" to write them.',
  'report.debt.note': 'A split step counts as several screens. A step shown on another page, a read, a write and a confirmation dialog have no screen of their own here. A placeholder counts as one word, and a card or row template counts once, whatever the data.',

  'report.transcripts.title': 'Screen-reader transcripts',
  'report.transcripts.body':
    'No screen-reader transcripts are in this report. They are recorded by a separate VoiceOver run, not by this tool.',

  'report.limits.title': 'Limits of automation',
  'report.limits.automated': 'Automated checks find some barriers and miss others. A page can pass every check here and still be hard to use.',
  'report.limits.notCompliance': 'This report is not a statement of conformance with WCAG, the ADA, the EAA or any other rule.',
  'report.limits.samples': 'Screens were audited with sample answers made from the action schemas, not with real visitors\u2019 answers.',
  'report.limits.people': 'Testing with disabled people is not replaced by any of this.',
  'report.limits.viewports': 'Only the reference viewports and the three modes were audited. Other window sizes get a live audit in the visitor\u2019s browser.',

  'report.owner.title': 'What the site owner keeps doing',
  'report.owner.storage': 'Do not read the ss-* items SHAPESHIFT keeps in the visitor\u2019s browser: they are the visitor\u2019s.',
  'report.owner.analytics': 'Do not add analytics that capture SHAPESHIFT events.',
  'report.owner.privacy': 'Mention SHAPESHIFT in your privacy notice.',
  'report.owner.originals': 'Keep your original pages accessible: SHAPESHIFT is built on top of them.',
};

export type Translate = (key: string, values?: Readonly<Record<string, string | number>>) => string;

export function makeTranslate(table: ReportCopy = REPORT_COPY): Translate {
  return (key, values = {}) => {
    const text = table[key];
    if (text === undefined) throw new Error(`report copy key missing: ${key}`);
    return text.replace(/\{(\w+)\}/g, (_, name: string) => {
      const value = values[name];
      if (value === undefined) throw new Error(`report copy ${key} needs {${name}}`);
      return String(value);
    });
  };
}
