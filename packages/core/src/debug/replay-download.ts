// Offers the text of a `.ssreplay` file for download (T-696). A Blob and a temporary link on this page: nothing is sent anywhere, and nothing is kept
// (no storage, no cache). The link is not the engine's network: a `blob:` address never leaves the browser.
// VERIFY IN BROWSER: `a.click()` on a link with `download` starts a save in all three engines, and revoking the address on the next task does not
// cancel it (Safari has needed a delay before).
import { REPLAY_FILE_NAME, REPLAY_MIME } from './replay';

export function downloadReplay(doc: Document, text: string): void {
  const url = URL.createObjectURL(new Blob([text], { type: REPLAY_MIME }));
  const link = doc.createElement('a');
  link.setAttribute('href', url);
  link.setAttribute('download', REPLAY_FILE_NAME);
  doc.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 0);
}
