/**
 * Test-only bundle entry (never shipped): registers the five form components so the specs in
 * this folder can run before they are added to src/catalog/register.ts. ss-fields-shim.ts
 * bundles this file and injects it into every page ahead of the shared fixture bundle.
 * Delete this file and the shim once register.ts and fixture/index.html include the five.
 * Every define* function is idempotent, so a later duplicate registration is harmless.
 */
import { defineSsChoiceCards } from '../../src/catalog/ss-choice-cards';
import { defineSsChoiceList } from '../../src/catalog/ss-choice-list';
import { defineSsDate } from '../../src/catalog/ss-date';
import { defineSsStepper } from '../../src/catalog/ss-stepper';
import { defineSsText } from '../../src/catalog/ss-text';

defineSsChoiceCards();
defineSsChoiceList();
defineSsDate();
defineSsStepper();
defineSsText();
