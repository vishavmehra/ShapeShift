// What a mapped peer screen is checked against. A peer has no FlowGraph, so the plan's bindings
// resolve in this fixed output schema instead of a site action's (I2), and its one flow intent is
// `choose` (the visitor picks an option). Nothing here can fire an action: there is no registered
// write or irreversible action, so I3 has nothing to route (R3: a peer's own action runs in the
// peer's window, never from this screen).
import type { BindingContext } from '../compile/invariants/typed-bindings';
import type { ActionContract, ActionSchema } from '../types';
import { PEER_DATA } from './types';

const text = { type: 'string' } as const;
const list = (items: ActionSchema): ActionSchema => ({ type: 'array', items });

/** The shape of `PeerData` as an action output schema. */
export const PEER_OUTPUT_SCHEMA: ActionSchema = {
  type: 'object',
  properties: {
    name: text,
    blocks: list(text),
    more: list(text),
    options: list({ type: 'object', properties: { id: text, label: text, title: text, value: text } }),
  },
};

/** The intent a peer choice fires; the screen's controls bind to `$flow.choose`. */
export const PEER_INTENT = 'choose';
/** The field of the choice list; it fills the one argument of `peer_choose`. */
export const PEER_CHOICE_FIELD = 'peerChoice';

const peer: ActionContract = {
  name: PEER_DATA,
  description: 'What the peer site sent',
  effect: 'read',
  inputSchema: { type: 'object', properties: { [PEER_CHOICE_FIELD]: text } },
  outputSchema: PEER_OUTPUT_SCHEMA,
};

/** The context `checkBindings` and `checkPlan` need for a mapped peer plan. */
export const peerBindingContext = (): BindingContext => ({
  actions: new Map([[PEER_DATA, peer]]),
  intents: new Set([PEER_INTENT]),
  targets: new Map([[PEER_CHOICE_FIELD, { action: PEER_DATA, arg: PEER_CHOICE_FIELD }]]),
});
