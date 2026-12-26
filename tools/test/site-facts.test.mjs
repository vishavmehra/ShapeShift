// The facts the evidence pages print about each site (tools/lib/site-facts.mjs) are read from the site's own files, so they can be
// checked against what the sites declare: an irreversible action has a review step, the assistant is offered no write action on the
// hotel, and the numbers of the regression sweep are the ones in sites/hotel/attest/regression.json.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { FACT_SITES, regressionFacts, siteFacts } from '../lib/site-facts.mjs';

const root = fileURLToPath(new URL('../..', import.meta.url));
const find = (sites, id) => sites.find((s) => s.id === id);

describe('site facts', async () => {
  const sites = await siteFacts(root);

  it('covers the hotel, the taxi and the steward, each with a network and at least one action', () => {
    expect(sites.map((s) => s.id)).toEqual(FACT_SITES);
    for (const s of sites) {
      expect(s.network.length, s.id).toBeGreaterThan(0);
      expect(s.actions.length, s.id).toBeGreaterThan(0);
    }
  });

  it('every irreversible action shows a review before it runs', () => {
    for (const s of sites) for (const a of s.actions.filter((x) => x.effect === 'irreversible')) expect(a.review, `${s.id}.${a.name}`).toBe(true);
  });

  it('the hotel offers its assistant read actions only: holding and booking are the site\'s own steps', () => {
    const hotel = find(sites, 'hotel');
    expect(hotel.actions.filter((a) => a.tool).every((a) => a.effect === 'read')).toBe(true);
    expect(hotel.actions.find((a) => a.name === 'book_room')).toMatchObject({ effect: 'irreversible', tool: false, personal: true });
  });

  it('the taxi offers booking and cancelling to its assistant as irreversible, both with a review', () => {
    const taxi = find(sites, 'taxi');
    expect(taxi.actions.find((a) => a.name === 'book_ride')).toMatchObject({ effect: 'irreversible', tool: true, review: true });
    expect(taxi.actions.find((a) => a.name === 'cancel_booking')).toMatchObject({ effect: 'irreversible', tool: true, review: true });
  });

  it('the steward has two read actions and names its peers, and no site offers a public MCP endpoint', () => {
    const steward = find(sites, 'steward');
    expect(steward.actions.map((a) => [a.name, a.effect])).toEqual([['list_sites', 'read'], ['prepare_request', 'read']]);
    expect(steward.peers.length).toBeGreaterThan(0);
    expect(sites.every((s) => s.publicMcp === false)).toBe(true);
  });

  it('the regression facts are the sweep file\'s own numbers', () => {
    const r = regressionFacts(root);
    const file = JSON.parse(readFileSync(`${root}/sites/hotel/attest/regression.json`, 'utf8'));
    expect(r.seed).toBe(file.seed);
    expect(r.agents.map((a) => a.agent)).toEqual(file.agents.map((a) => a.agent));
    expect(r.agents[0].points[0]).toEqual({ param: file.agents[0].points[0].param, shaped: file.agents[0].points[0].completion.shaped, aa: file.agents[0].points[0].completion.aa, ratio: file.agents[0].points[0].ratio.aa });
  });
});
