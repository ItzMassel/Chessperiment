type StoredLogic = { blocklyXml?: string; variables?: unknown[]; logic?: unknown[] } | undefined;

/** The part of a square's stored logic that bulk editing would overwrite. */
function fingerprint(def: StoredLogic): string {
    if (!def) return '';
    const hasContent = !!def.blocklyXml || (def.variables?.length ?? 0) > 0 || (def.logic?.length ?? 0) > 0;
    if (!hasContent) return '';
    return JSON.stringify([def.blocklyXml || '', def.variables ?? [], def.logic ?? []]);
}

/** Squares among `squares` (not the first) whose stored logic differs from the first one's. */
export function findDifferingSquares(
    squareLogic: Record<string, StoredLogic> | undefined,
    squares: string[]
): string[] {
    if (squares.length < 2) return [];
    const base = fingerprint(squareLogic?.[squares[0]]);
    return squares.slice(1).filter(s => fingerprint(squareLogic?.[s]) !== base);
}
