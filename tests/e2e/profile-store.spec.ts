/**
 * The stored profile (performance.md 2.1, 2.2; privacy.md §7; T-495):
 *   - it is small: the sealed record is at most PROFILE_MAX_BYTES of profile plus the cipher's own overhead (an IV and a tag), one record;
 *   - it is read after the engine file has arrived, never before (nothing but the engine reads it; a visit that has pressed nothing loads neither, PF-07);
 *   - a visitor who has not chosen leaves no database behind: loading the page writes nothing.
 * Only sizes and times are read, never the profile's content (R6). Chromium only: the engine and the store are the same code in all three.
 * Time is real here (no fake clock): the engine file's `responseEnd` and the read are on the same clock.
 */
import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { PROFILE_MAX_BYTES } from '../../packages/core/src/config/thresholds';
import { launcher, openHotel, personaliseAs, profileDbExists, shapedScreenUp } from '../support/personalise';

test.skip(({ browserName }) => browserName !== 'chromium', 'one engine: the store is the same code in all three');
test.describe.configure({ timeout: 120_000 });

// AES-GCM, fixed by the algorithm (profile/crypto.ts): a 12-byte IV beside the record, a 16-byte tag at the end of the ciphertext.
const GCM_IV_BYTES = 12;
const GCM_TAG_BYTES = 16;
const ENGINE_FILE = /\/shapeshift\/shapeshift\.js(\?|$)/;

interface Sealed {
  records: number;
  ivBytes: number[];
  ctBytes: number[];
}

/** The sizes of what the profile database holds, nothing of what it says. */
const sealedSizes = (page: Page): Promise<Sealed> =>
  page.evaluate(
    () =>
      new Promise<Sealed>((resolve, reject) => {
        const open = indexedDB.open('shapeshift-profile');
        open.onerror = () => reject(open.error);
        open.onsuccess = () => {
          const db = open.result;
          const all = db.transaction('profile').objectStore('profile').getAll();
          all.onerror = () => {
            db.close();
            reject(all.error);
          };
          all.onsuccess = () => {
            db.close();
            const rows = all.result as { iv: Uint8Array; ct: ArrayBuffer }[];
            resolve({ records: rows.length, ivBytes: rows.map((r) => r.iv.byteLength), ctBytes: rows.map((r) => r.ct.byteLength) });
          };
        };
      }),
  );

/** Before any page script: note the time of every transaction on the profile store (the engine's read goes through this call). */
async function noteProfileReads(page: Page): Promise<void> {
  // VERIFY IN BROWSER: the engine reads the profile through IDBDatabase.transaction on the 'profile' store (profile/idb.ts); a different call would leave this list empty.
  await page.addInitScript(() => {
    const reads: number[] = [];
    (window as unknown as { __ssProfileReads: number[] }).__ssProfileReads = reads;
    const original = IDBDatabase.prototype.transaction;
    IDBDatabase.prototype.transaction = function (this: IDBDatabase, storeNames: string | string[], mode?: IDBTransactionMode, options?: IDBTransactionOptions): IDBTransaction {
      if (this.name === 'shapeshift-profile' && ([] as string[]).concat(storeNames).includes('profile')) reads.push(performance.now());
      return original.call(this, storeNames, mode as IDBTransactionMode, options);
    };
  });
}

test('the stored profile is one small sealed record', async ({ page }) => {
  await openHotel(page, { clock: false });
  await personaliseAs(page, 'lean');
  const sealed = await sealedSizes(page);
  expect(sealed.records, 'one record').toBe(1);
  expect(sealed.ivBytes, 'the IV').toEqual([GCM_IV_BYTES]);
  const [ct = 0] = sealed.ctBytes;
  expect(ct, 'sealed bytes').toBeGreaterThan(GCM_TAG_BYTES);
  expect(ct - GCM_TAG_BYTES, 'profile bytes before sealing, at most PROFILE_MAX_BYTES').toBeLessThanOrEqual(PROFILE_MAX_BYTES);
});

test('the stored profile is read after the engine file has arrived, never before it', async ({ page }) => {
  await openHotel(page, { clock: false });
  await personaliseAs(page, 'lean');

  await noteProfileReads(page); // for the next load of the page
  await page.reload({ waitUntil: 'networkidle' });
  await expect(launcher(page)).toBeVisible();
  const before = await page.evaluate((file) => ({
    reads: (window as unknown as { __ssProfileReads: number[] }).__ssProfileReads.length,
    engineFiles: (performance.getEntriesByType('resource') as PerformanceResourceTiming[]).filter((e) => new RegExp(file).test(e.name)).length,
  }), ENGINE_FILE.source);
  expect(before, 'before the press: no engine file and no read of the stored profile (PF-07)').toEqual({ reads: 0, engineFiles: 0 });

  await launcher(page).click(); // the saved settings are applied by the press
  await shapedScreenUp(page);
  const { reads, engineEnds } = await page.evaluate((file) => ({
    reads: (window as unknown as { __ssProfileReads: number[] }).__ssProfileReads,
    engineEnds: (performance.getEntriesByType('resource') as PerformanceResourceTiming[]).filter((e) => new RegExp(file).test(e.name)).map((e) => e.responseEnd),
  }), ENGINE_FILE.source);
  expect(engineEnds.length, 'the engine file was fetched on this load').toBeGreaterThanOrEqual(1);
  expect(reads.length, 'the profile was read to start the visitor\'s screens').toBeGreaterThanOrEqual(1);
  const firstEngineEnd = Math.min(...engineEnds);
  expect(Math.min(...reads), 'first read, ms after the engine file arrived').toBeGreaterThanOrEqual(firstEngineEnd);
});

test('a visitor who has not chosen leaves no database behind', async ({ page }) => {
  await noteProfileReads(page);
  await openHotel(page, { clock: false });
  await expect(launcher(page)).toBeVisible();
  const reads = await page.evaluate(() => (window as unknown as { __ssProfileReads: number[] }).__ssProfileReads.length);
  expect(reads, 'no read of a profile that is not there').toBe(0);
  expect(await profileDbExists(page), 'no profile database was made by loading the page').toBe(false);
});
