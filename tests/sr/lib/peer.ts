/**
 * The scripted agents of the Steward's call to the hotel, as tests/e2e/steward.spec.ts scripts them (no model, no key): the front agent asks
 * the directory desk and then the hotel; the hotel's front agent answers with a room choice in a ```cruse-ui fence, which becomes the
 * "From Seabreeze Hotel" region. No preset label: the visitor has chosen nothing, so nothing is sent.
 */
import type { AgentScript } from '../../support/agents';

const TASK = 'Which room can I book?';
const ROOMS = {
  version: 1,
  components: [{ kind: 'choice', id: 'room', title: 'Which room?', options: [
    { title: 'Garden room', value: 'garden', subtitle: 'Rs 4,200 a night' },
    { title: 'Sea room', value: 'sea', subtitle: 'Rs 5,900 a night' },
  ] }],
};
const fence = `\n\`\`\`cruse-ui\n${JSON.stringify(ROOMS)}\n\`\`\``;

export const PEER_SCRIPTS: AgentScript[] = [
  { offers: 'directory_desk', calls: [{ name: 'directory_desk', args: { request: TASK } }, { name: 'seabreeze_hotel', args: { request: TASK } }], reply: 'The hotel has two rooms.' },
  { offers: 'website_prepare_request', calls: [{ name: 'website_prepare_request', args: { task: TASK } }], reply: TASK },
  { offers: 'rates_desk', calls: [{ name: 'rates_desk', args: { request: TASK } }], reply: `Two rooms are free.${fence}` },
  { offers: 'website_get_policies', calls: [{ name: 'website_get_policies', args: {} }], reply: 'Check-in from 14:00.' },
];
