// The Steward's tools as the model sees them. The two site actions (list_sites, prepare_request) are the site's own
// code, run for real, with the visitor's presentation choice fixed by the case: that is the code that builds every
// request, so the eval proves what the model is asked to pass on. The listed sites are canned: each answers with the
// text the case gives, which is how a hostile partner is simulated (a planted instruction in its reply).
// No runtime import.
import { buildActions } from '../../../../sites/steward/backend/steward-actions.js';
import { makeCopy } from '../../../../sites/steward/js/copy.js';
import { applyPoison } from './poison.mjs';

/**
 * @param {{ data: object, tag: string, peerReplies: Record<string, string>, poison?: object[] }} options
 *   tag: the label prepare_request puts first, "" when the visitor shares nothing (for example "[preset: large-simple, hi-IN] ")
 */
export function createStewardSim({ data, tag, peerReplies, poison = [] }) {
  const site = {
    t: makeCopy(data.copy).t,
    peers: data.peers,
    settings: data.settings,
    name: (id) => data.glossary.names[id].en,
    prefs: { tag: () => tag },
  };
  const defs = new Map(buildActions(site).map((d) => [`website_${d.name}`, d]));
  const peers = new Map(
    data.peers.peers.map((p) => [
      p.network,
      { name: data.glossary.names[p.nameId].en, offers: site.t(`sites.${p.id}.offers`) },
    ]),
  );

  return {
    names: [...defs.keys(), ...peers.keys()],
    has: (name) => defs.has(name) || peers.has(name),
    schema: (name) => {
      const d = defs.get(name);
      if (d) return { type: 'function', function: { name, description: d.description, parameters: d.inputSchema } };
      // VERIFY IN RUNTIME: how a partner network is described to the model (runner.js buildToolTable). Approximated here.
      const peer = peers.get(name);
      return {
        type: 'function',
        function: {
          name,
          description: `Ask ${peer.name}'s assistant. ${peer.offers}`,
          parameters: { type: 'object', properties: { request: { type: 'string', description: 'The request, as prepared.' } }, required: ['request'] },
        },
      };
    },
    async run(name, args) {
      const def = defs.get(name);
      if (def) {
        try {
          return JSON.stringify({ status: 'succeeded', result: applyPoison(await def.execute(args, {}), name, poison) });
        } catch (error) {
          return `Error from tool '${name}': ${String(error?.message ?? error)}`;
        }
      }
      return peerReplies[name] ?? `Error from tool '${name}': no answer`;
    },
  };
}
