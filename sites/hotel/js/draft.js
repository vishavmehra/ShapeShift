// The booking draft keeps the guest's name and email only while its hold lasts (security review S3-8).
// Once expiresAt passes they are dropped from the stored draft: on the next read, and by a timer
// while any page of the site is open in the tab. The draft keeps the ended hold's id and stay.

/** @param store  { get, set, clear } over one stored value (js/site.js slot) */
export function guestDraft(store) {
  let timer;
  const ended = (draft) => Date.parse(draft?.expiresAt) <= Date.now();
  const get = () => {
    const draft = store.get();
    if (!ended(draft) || (draft.guestName === undefined && draft.guestEmail === undefined)) return draft;
    const { guestName, guestEmail, ...stay } = draft;
    store.set(stay);
    return stay;
  };
  const arm = (draft) => {
    clearTimeout(timer);
    const left = Date.parse(draft?.expiresAt) - Date.now();
    if (!(left > 0)) return;
    timer = setTimeout(get, left + 1000);
    timer.unref?.(); // Node only: a pending timer must not keep a test process open
  };
  arm(get());
  return {
    get,
    set(draft) {
      store.set(draft);
      arm(draft);
    },
    clear() {
      clearTimeout(timer);
      store.clear();
    },
  };
}

/**
 * What the review page can show for a draft: "missing" (no hold), "details" (a hold, but the guest's
 * name and email are not in it: not typed yet, or dropped when the hold ended) or "ready".
 */
export function reviewState(draft) {
  if (!draft?.holdId) return "missing";
  return draft.guestName && draft.guestEmail ? "ready" : "details";
}
