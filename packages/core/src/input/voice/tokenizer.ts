// Token ids back to words, from the model's own `tokenizer.json` (a pinned, hash-checked file: the
// loader hands it over only after its SHA-256 matched). Decoding only: we never turn text into ids.
//
// Reads the parts of the Hugging Face tokenizer format we need: `model.vocab` (piece to id) and
// `added_tokens` (the special ones, dropped from the output). Pieces are SentencePiece style: "▁" marks
// a word start, and `<0xHH>` is one raw byte, so a letter split over several byte pieces is rebuilt as
// UTF-8 before it becomes text.
// VERIFY IN BROWSER (with the real pinned file): that Moonshine's tokenizer is this style (the decoder
// chain Replace "▁" with " ", ByteFallback, Fuse, Strip one leading space), by decoding a known
// transcript. A different style fails the "decodes a known sentence" check, not silently.

export interface Tokenizer {
  /** The words for these ids. Special ids and ids the vocabulary does not have are skipped. */
  decode(ids: readonly number[]): string;
}

const BYTE_PIECE = /^<0x([0-9A-Fa-f]{2})>$/;
const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** The tokenizer in these bytes, or `undefined` if it is not the format above. */
export function readTokenizer(bytes: Uint8Array): Tokenizer | undefined {
  let json: unknown;
  try {
    json = JSON.parse(new TextDecoder().decode(bytes));
  } catch {
    return undefined;
  }
  const model = isRecord(json) ? json['model'] : undefined;
  const vocab = isRecord(model) ? model['vocab'] : undefined;
  if (!isRecord(vocab)) return undefined;
  const pieces = new Map<number, string>();
  for (const [piece, id] of Object.entries(vocab)) {
    if (typeof id !== 'number' || !Number.isInteger(id) || id < 0) return undefined;
    pieces.set(id, piece);
  }
  if (pieces.size === 0) return undefined;
  const special = new Set<number>();
  const added = isRecord(json) ? json['added_tokens'] : undefined;
  if (Array.isArray(added)) {
    for (const t of added as unknown[]) {
      if (isRecord(t) && typeof t['id'] === 'number' && t['special'] === true) special.add(t['id']);
    }
  }
  const encoder = new TextEncoder();
  return {
    decode(ids) {
      const out: number[] = [];
      for (const id of ids) {
        const piece = special.has(id) ? undefined : pieces.get(id);
        if (piece === undefined) continue;
        const byte = BYTE_PIECE.exec(piece);
        if (byte?.[1] !== undefined) out.push(parseInt(byte[1], 16));
        else out.push(...encoder.encode(piece.replaceAll('\u2581', ' ')));
      }
      const text = new TextDecoder().decode(Uint8Array.from(out));
      return (text.startsWith(' ') ? text.slice(1) : text).trimEnd();
    },
  };
}
