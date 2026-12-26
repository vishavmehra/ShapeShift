// Small fixes to the runtime's key panel, made from this page after the runtime has mounted it (the runtime
// itself is never edited). D-116, from the a11y audit of the panel:
//   b. the profile hint is a live region, and the key field points at it while the hint is a warning;
//   c. Save and start and Connect reload or leave the page, and the visitor lands on <body> with the drawer
//      closed and nothing said. After the return, the page's own status line says what happened and the
//      drawer opens.
// Everything the runtime says here is read, never written back, and no key is read at all.
// VERIFY IN RUNTIME: ui.js ids #ns-profile-hint, #ns-key, #ns-apply, #ns-connect-otari, #ns-connect-otari-eu,
// #ns-connect-openrouter, and the drawer's class ns-settings (seen at 59efd72; test/assistant-panel.test.mjs).

export const PENDING_KEY = "ss.panel.pending";
/** Save and start reloads after a model check that is one network call: ten seconds was too short on a slow link. */
export const PENDING_MS = 30_000;
const BUTTONS = "#ns-apply, #ns-connect-otari, #ns-connect-otari-eu, #ns-connect-openrouter";

/** Which return this page load is, if any: "apply" (reload after Save and start), "connect" (back from a sign-in) or null. */
export function returnKind({ flag, now, navigation, search }) {
  const [kind, at] = String(flag ?? "").split("@");
  if (!["apply", "connect"].includes(kind) || !(now - Number(at) < PENDING_MS)) return null;
  if (kind === "apply") return navigation === "reload" ? "apply" : null;
  const params = new URLSearchParams(search);
  return params.has("code") || params.has("error") ? "connect" : null;
}

/** Call once the runtime has mounted. Marks the hint, follows its class, and remembers which button was pressed. */
export function watchPanel(doc, storage) {
  const hint = doc.querySelector("#ns-profile-hint");
  const key = doc.querySelector("#ns-key");
  hint?.setAttribute("role", "status");
  if (hint && key) {
    const follow = () => (hint.classList.contains("warn") ? key.setAttribute("aria-describedby", "ns-profile-hint") : key.removeAttribute("aria-describedby"));
    follow();
    new MutationObserver(follow).observe(hint, { attributes: true, attributeFilter: ["class"] });
  }
  doc.querySelector("#agent-app")?.addEventListener(
    "click",
    (event) => {
      const id = event.target.closest?.(BUTTONS)?.id;
      if (id) storage.setItem(PENDING_KEY, `${id === "ns-apply" ? "apply" : "connect"}@${Date.now()}`);
    },
    true,
  );
}

/** Read the flag once. Returns the kind, or null; always clears it. Call before the runtime boots for the address. */
export function takeReturn({ storage, now = Date.now(), navigation, search }) {
  const flag = storage.getItem(PENDING_KEY);
  if (flag !== null) storage.removeItem(PENDING_KEY);
  return returnKind({ flag, now, navigation, search });
}

/** Say what happened in the page's status line and open the drawer. The runtime's own message is the one it just wrote in the hint. */
export function announceReturn(doc, kind, { status, appliedText, neededKey }) {
  const hint = doc.querySelector("#ns-profile-hint")?.textContent?.trim();
  if (kind === "connect" && hint) status.textContent = hint;
  else if (kind === "apply" && !neededKey) status.textContent = appliedText;
  const drawer = doc.querySelector("details.ns-settings");
  if (drawer) drawer.open = true;
}
