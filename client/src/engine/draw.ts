import type { BoardClass } from './board';
import { Bishop, Knight, King } from './piece';
import { toCoords } from './utils';

/**
 * Helpers for the drawn games of chess: not enough pieces left to mate, the same position three
 * times, 50 moves without a pawn move or capture. They only read the board, so a game server can
 * use them on any board it holds (Game in game.ts puts them together).
 */

/** Moves (half-moves) without a pawn move or capture after which the 50-move rule draws. */
export const FIFTY_MOVE_HALFMOVES = 100;
/** How often the same position has to occur to draw by repetition. */
export const REPETITIONS_FOR_DRAW = 3;

/**
 * A text that is the same for two positions that count as the same for the repetition rule:
 * the pieces, whose turn it is, whether kings and rooks may still castle and whether a pawn
 * may be taken en passant.
 */
export function positionKey(board: BoardClass): string {
    const squares = board.getSquares();
    const parts: string[] = [];
    for (const square of Object.keys(squares).sort()) {
        const pieces = [squares[square], ...board.getSharedPieces(square)];
        for (const piece of pieces) {
            if (!piece) continue;
            const type = piece.type.toLowerCase();
            let part = `${square}:${piece.color[0]}${type}`;
            if (type === 'king' || type === 'rook') part += piece.hasMoved ? '+' : '-';
            if ((piece as any).isCustom && Object.keys((piece as any).variables || {}).length > 0) {
                part += JSON.stringify((piece as any).variables);
            }
            parts.push(part);
        }
        if (!board.isActive(square)) parts.push(`${square}:off`);
    }

    const history = board.getHistory();
    const last = history[history.length - 1];
    if (last && Math.abs(toCoords(last.from)[1] - toCoords(last.to)[1]) === 2 && board.getPiece(last.to)?.type.toLowerCase() === 'pawn') {
        parts.push(`ep:${last.to}`);
    }
    return `${board.getTurn()}|${parts.join(',')}`;
}

/**
 * True when neither side can possibly mate: king against king, a king and one bishop or knight
 * against a king, or only kings and bishops that all stand on squares of one color.
 * Anything unusual (custom pieces, square logic, hex boards) is never called a draw.
 */
export function isInsufficientMaterial(board: BoardClass): boolean {
    if (board.gridType !== 'square' || Object.keys(board.squareLogic).length > 0) return false;

    const squares = board.getSquares();
    const kings = { white: 0, black: 0 };
    const minors: { piece: Bishop | Knight; square: string }[] = [];
    for (const square in squares) {
        if (board.getSharedPieces(square).length > 0) return false;
        const piece = squares[square];
        if (!piece) continue;
        if (piece instanceof King) kings[piece.color]++;
        else if (piece instanceof Bishop || piece instanceof Knight) minors.push({ piece, square });
        else return false; // a pawn, rook, queen or custom piece
    }
    if (kings.white !== 1 || kings.black !== 1) return false;

    if (minors.length <= 1) return true;
    if (!minors.every(m => m.piece instanceof Bishop)) return false;
    const colors = new Set(minors.map(m => { const [x, y] = toCoords(m.square); return (x + y) % 2; }));
    return colors.size === 1;
}

/** The 50-move rule: 100 half-moves without a pawn move or capture. */
export function isFiftyMoveDraw(board: BoardClass): boolean {
    return board.getHalfmoveClock() >= FIFTY_MOVE_HALFMOVES;
}

/** The current position has occurred three times. */
export function isThreefoldRepetition(board: BoardClass): boolean {
    return board.getPositionRepetitions() >= REPETITIONS_FOR_DRAW;
}
