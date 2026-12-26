// Steward's two actions as the runtime registers them (skill templates/site-actions.js shape).
// Both only read: list_sites reads the page's own list of sites, and prepare_request reads the visitor's
// presentation choice and builds text. Neither changes anything, so both are effect "read" and the runtime
// asks no confirmation. The business rules live in js/request.js and js/prefs.js.
import { prepareRequest } from "../js/request.js";

const text = (description, extra = {}) => ({ type: "string", description, ...extra });

/**
 * @param site  { t, peers, settings, prefs, name(id) }: the loaded site (js/site.js) or a stand-in in tests
 * @returns the action definitions to register
 */
export function buildActions(site) {
  const { t, peers, settings, prefs, name } = site;

  const listSites = {
    name: "list_sites",
    description:
      "Lists the sites Steward can ask, each with its name, what it offers, the name of the tool that asks it and the link to its own page. Call it before you say which sites you can ask, and whenever you name a site, so you can give the visitor its link.",
    effect: "read",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
    outputSchema: {
      type: "object",
      additionalProperties: false,
      required: ["sites"],
      properties: {
        sites: {
          type: "array",
          items: {
            type: "object",
            additionalProperties: false,
            required: ["id", "name", "offers", "tool", "link"],
            properties: {
              id: text("The site's short id."),
              name: text("The site's name."),
              offers: text("What the site can answer."),
              tool: text("The name of the tool that asks this site."),
              link: text("The link to the site's own page."),
            },
          },
        },
      },
    },
    execute: () => ({
      sites: peers.peers.map((peer) => ({
        id: peer.id,
        name: name(peer.nameId),
        offers: t(`sites.${peer.id}.offers`),
        tool: peer.network,
        link: `${peer.origin}/`,
      })),
    }),
  };

  const prepare = {
    name: "prepare_request",
    description:
      "Builds the exact text to send to a listed site. Call it with the plain task, such as a question about rooms with exact dates and the number of guests. Never put a name, email address, phone number or booking code in it. It adds the visitor's presentation label by itself. Returns request: pass that to the site's tool character for character, and never type or change a label yourself. Refuses, with a reason and nothing to send, when the task is too long or holds a personal detail.",
    effect: "read",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      required: ["task"],
      // 500 is only a guard against huge input. The real limit is the card's 140 characters, and
      // prepareRequest refuses with a reason that says so, which a bare schema error would not.
      properties: { task: text("What the listed site should be asked, in plain words.", { minLength: 1, maxLength: 500 }) },
    },
    outputSchema: {
      type: "object",
      additionalProperties: false,
      properties: {
        ok: { type: "boolean" },
        request: text("The text to send, unchanged."),
        reason: text("Why nothing was prepared."),
        code: text("A short code for the reason."),
      },
    },
    execute: ({ task }) => {
      const verdict = prepareRequest(task, { tag: prefs.tag(), maxChars: settings.maxRequestChars });
      if (verdict.ok) return { ok: true, request: verdict.request };
      return { ok: false, code: verdict.code, reason: t(`request.refuse.${verdict.code}`, verdict.params) };
    },
  };

  return [listSites, prepare];
}
