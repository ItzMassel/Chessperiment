import { Square } from './types';

/**
 * The most columns or rows a board has (the editor makes boards of up to 32 x 32). The engine
 * clamps every board it creates to it, and a game server should refuse bigger boards with it.
 * Files are named by letters from "a" on; the columns after "z" continue in character order.
 */
export const MAX_BOARD_SIZE = 32;

/** A board dimension made usable: a whole number from 1 to MAX_BOARD_SIZE (8 for anything else). */
export function clampBoardSize(size: unknown): number {
    const n = Math.floor(Number(size));
    return Number.isFinite(n) ? Math.min(MAX_BOARD_SIZE, Math.max(1, n)) : 8;
}

export function toCoords(square: Square): [number, number] {
    if (square.includes(',')) {
        const [col, row] = square.split(',').map(s => parseInt(s, 10));
        return [col, row];
    }
    const file = square.charCodeAt(0) - 'a'.charCodeAt(0);
    const rank = parseInt(square.slice(1), 10) - 1;
    return [file, rank];
}

export function toSquare(coords: [number, number], useAlgebraic: boolean = true): Square {
    if (!useAlgebraic) {
        return `${coords[0]},${coords[1]}`;
    }
    const file = String.fromCharCode('a'.charCodeAt(0) + coords[0]);
    const rank = coords[1] + 1;
    return `${file}${rank}` as Square;
}
