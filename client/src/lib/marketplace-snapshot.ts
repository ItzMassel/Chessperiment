// Builds the public snapshot stored on a marketplace item at publish time. The owner's user id
// is never part of it: the snapshot is returned to every client that plays or forks the item.

type AnyRecord = Record<string, any>;

function clone<T>(value: T): T {
    return value === undefined ? value : JSON.parse(JSON.stringify(value));
}

function anonymizeSquareLogic(squareLogic: AnyRecord | undefined | null): AnyRecord {
    const out: AnyRecord = {};
    for (const [key, def] of Object.entries(squareLogic || {})) {
        out[key] = def && typeof def === 'object' ? { ...def, userId: '' } : def;
    }
    return out;
}

/** Project (game) or board document -> snapshot without owner id or edit history. */
export function snapshotDocument(doc: AnyRecord): AnyRecord {
    const copy = clone(doc);
    delete copy.history;
    copy.userId = '';
    if (copy.squareLogic) copy.squareLogic = anonymizeSquareLogic(copy.squareLogic);
    if (Array.isArray(copy.customPieces)) {
        copy.customPieces = copy.customPieces.map((p: AnyRecord) => (p && typeof p === 'object' ? { ...p, userId: '' } : p));
    }
    return copy;
}

/** Piece set + its pieces -> snapshot without owner id. */
export function snapshotPieceSet(set: AnyRecord, pieces: AnyRecord[]): { set: AnyRecord; pieces: AnyRecord[] } {
    return {
        set: { ...clone(set), userId: '' },
        pieces: (pieces || []).map(p => ({ ...clone(p), userId: '' })),
    };
}

export function snapshotFor(sourceType: 'project' | 'board' | 'pieceSet', data: AnyRecord): AnyRecord {
    if (sourceType === 'pieceSet') return snapshotPieceSet(data.set, data.pieces);
    return snapshotDocument(data);
}
