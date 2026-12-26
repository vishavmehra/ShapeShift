// The lean room list's "More about this room": before that page is solved, the room-details read (the info step's
// `data_from`) is run once per listed room and joined into the search result as `rooms[i].details` (D-156,
// design-doc §28 "room_details: Expandable in list"). READS ONLY and no model (R2, R3): the queue is asked for an
// action whose contract says `read`, with the one argument the choose step stores, and nothing is dispatched to the
// FlowStore, so the FlowEvent log is the same as without it. The wait is bounded by `SLOW_NOTICE_MS`: past it the
// list is drawn without the disclosure (it still holds the room; the held page shows the same facts) and the late
// answers are dropped. Nothing here is stored, logged or sent anywhere: the outputs go to the DataStore only.
import { SLOW_NOTICE_MS } from '../config/thresholds';
import type { DataStore } from '../data/store';
import { ID_FIELD } from '../flow/spec-copy';
import type { Stay } from '../flow/stay';
import type { ActionQueue } from '../ports/action-queue';
import { refusalCode } from '../ports/receipt-map';
import type { ActionContract, FlowGraph, JsonValue } from '../types';

/** Reads the details of every room on the list (when the site asked for them) and joins them into the data. */
export type StayDetails = (stay: Stay) => Promise<void>;

type Record_ = Readonly<Record<string, JsonValue>>;
const isRecord = (v: unknown): v is Record_ => typeof v === 'object' && v !== null && !Array.isArray(v);

export function createStayDetails(d: {
  readonly graph: FlowGraph;
  readonly contracts: readonly ActionContract[];
  readonly queue: ActionQueue;
  readonly data: DataStore;
}): StayDetails {
  const byName = new Map(d.contracts.map((c) => [c.name, c]));
  /** The details action takes the choose step's field and nothing else (`{room}`), and it only reads. */
  const takesOnly = (c: ActionContract | undefined, field: string): boolean => {
    const props = c?.inputSchema['properties'];
    return c?.effect === 'read' && isRecord(props) && Object.keys(props).length === 1 && Object.hasOwn(props, field);
  };
  return async function details(stay) {
    const { options_from: from, field } = stay.choose;
    const action = stay.info.data_from;
    const [source, prop, ...deeper] = from.split('.');
    if (source === undefined || prop === undefined || deeper.length > 0 || !takesOnly(byName.get(action), field)) return;
    const before = d.data.get(source);
    const rooms = isRecord(before) ? before[prop] : undefined;
    if (!Array.isArray(rooms)) return;
    const want = rooms.filter((r): r is Record_ => isRecord(r) && r['details'] === undefined && r[ID_FIELD] !== undefined);
    if (want.length === 0) return;
    // A room whose read failed or was refused simply has no disclosure; the others keep theirs.
    const readOne = async (room: Record_): Promise<JsonValue | undefined> => {
      try {
        const { receipt } = await d.queue.enqueue({ flow: d.graph.flow, step: stay.choose.id, action, args: { [field]: room[ID_FIELD] as JsonValue } });
        return receipt.status === 'succeeded' && refusalCode(receipt.output) === undefined ? receipt.output : undefined;
      } catch {
        return undefined;
      }
    };
    let timer: ReturnType<typeof setTimeout> | undefined;
    const slow = new Promise<undefined>((resolve) => {
      timer = setTimeout(() => resolve(undefined), SLOW_NOTICE_MS);
    });
    const got = await Promise.race([Promise.all(want.map(readOne)), slow]);
    clearTimeout(timer);
    // Too slow, or a newer search replaced the list meanwhile: draw what is there.
    if (got === undefined || d.data.get(source) !== before) return;
    const known = new Map(want.map((r, i) => [r, got[i]] as const));
    const joined = rooms.map((r) => {
      const found = isRecord(r) ? known.get(r) : undefined;
      return isRecord(found) ? { ...(r as Record_), details: found } : r;
    });
    d.data.put(source, { ...(before as Record_), [prop]: joined });
  };
}
