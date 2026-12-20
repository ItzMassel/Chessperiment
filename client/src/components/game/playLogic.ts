// Pure helpers of the custom game play board (PlayBoard.tsx), kept free of React so that they can be tested.
// Run the tests with:  npx tsx --test src/components/game/playLogic.test.ts   (from the client folder)
import { Piece, CustomPiece } from '../../engine/piece';
import { BoardClass } from '../../engine/board';
import { Game, type DrawReason } from '../../engine/game';
import type { Square } from '../../engine/types';

type Color = 'white' | 'black';

// ---------------------------------------------------------------------------------------------
// Pieces
// ---------------------------------------------------------------------------------------------

const STANDARD_TYPES = ['pawn', 'knight', 'bishop', 'rook', 'queen', 'king'];

/**
 * The custom piece a piece type of the board refers to. The board editor stores the id of a custom
 * piece plus the colour (`<id>_white`), other sources store the plain id or the name.
 * The id is looked at first. A standard type ("pawn") is never taken for a custom piece that only
 * happens to have the same name.
 */
export function findCustomPieceDefinition(customPieces: any[] | undefined | null, type: string): any | undefined {
    if (!customPieces || !type) return undefined;
    const byId = customPieces.find(cp => cp?.id && (cp.id === type || `${cp.id}_white` === type || `${cp.id}_black` === type));
    if (byId) return byId;
    if (STANDARD_TYPES.includes(type.toLowerCase())) return undefined;
    return customPieces.find(cp => cp?.name === type);
}

/** A piece of the game from the data of the project (or of the server). */
export function createPieceFromData(id: string, type: string, color: string, position: string, customPieces: any[] | undefined | null): Piece {
    const definition = findCustomPieceDefinition(customPieces, type);
    if (!definition) return Piece.create(id, type, color as Color, position as Square);

    // Both 'rules' (Piece.ts) and 'moves' (stored projects) are in use
    const rules = definition.rules || definition.moves || [];
    const logic = definition.logic || [];
    // The name is what rules of other pieces refer to ("captured by Dragon"), not the internal id
    const piece = Piece.create(id, type, color as Color, position as Square, rules, logic, definition.name || type);

    // A custom piece without moves and logic that is named like a standard piece is a standard
    // piece: only real custom pieces carry what the rest of the engine expects of them.
    if (piece instanceof CustomPiece) {
        // The project lists the variables' names. The piece needs an object of values: values set on
        // the list itself would be lost as soon as the board is saved to the move history.
        const declared: any[] = definition.variables || [];
        piece.variables = Object.fromEntries(declared.map(v => [v.name || v.id, 0]));
        piece.isCustom = true;
        piece.pixelsWhite = definition.pixelsWhite;
        piece.pixelsBlack = definition.pixelsBlack;
        piece.image = color === 'white' ? definition.imageWhite : definition.imageBlack;
    }
    return piece;
}

/** Whether two states of a piece look the same (used to skip needless redraws of a piece). */
export function samePieceView(a: Piece, b: Piece): boolean {
    if (a === b) return true;
    if (a.id !== b.id || a.position !== b.position || a.type !== b.type || a.color !== b.color) return false;
    const x = a as any, y = b as any;
    if (x.image !== y.image || x.pixelsWhite !== y.pixelsWhite || x.pixelsBlack !== y.pixelsBlack) return false;
    // cooldown, charge and mode are variables, shown on the piece
    return JSON.stringify(x.variables ?? null) === JSON.stringify(y.variables ?? null);
}

// ---------------------------------------------------------------------------------------------
// Move history: a board per position, so that undo and looking back restore everything
// ---------------------------------------------------------------------------------------------

export interface PlayHistory {
    /** The board after each move; entry 0 is the start position, the last entry the live position. */
    boards: BoardClass[];
    /** The entry that is shown. */
    viewIndex: number;
}

export function startHistory(board: BoardClass): PlayHistory {
    return { boards: [board.clone()], viewIndex: 0 };
}

export function isViewingLive(history: PlayHistory): boolean {
    return history.viewIndex === history.boards.length - 1;
}

/**
 * Adds the live position after a move. Whoever looks at the latest position keeps following the
 * game; whoever looks at an earlier one stays where they are.
 */
export function recordMove(history: PlayHistory, liveBoard: BoardClass): PlayHistory {
    const follow = isViewingLive(history);
    const boards = [...history.boards, liveBoard.clone()];
    return { boards, viewIndex: follow ? boards.length - 1 : history.viewIndex };
}

/** A copy of the board at `index` that can be shown (or played on), or null if there is none. */
export function boardAt(history: PlayHistory, index: number): BoardClass | null {
    const board = history.boards[index];
    return board ? board.clone() : null;
}

export function viewAt(history: PlayHistory, index: number): PlayHistory {
    if (!history.boards[index]) return history;
    return { ...history, viewIndex: index };
}

/** The history without its last move (shown: the position before it), or null if no move was made. */
export function withoutLastMove(history: PlayHistory): PlayHistory | null {
    if (history.boards.length <= 1) return null;
    const boards = history.boards.slice(0, -1);
    return { boards, viewIndex: boards.length - 1 };
}

// ---------------------------------------------------------------------------------------------
// Moves and promotion
// ---------------------------------------------------------------------------------------------

/** Plays a move of the other player on the live game. Their move was checked by the server already. */
export function applyIncomingMove(game: Game, move: { from?: string; to?: string; promotion?: string }): boolean {
    if (!move.from || !move.to) return false;
    return game.forceMove(move.from as Square, move.to as Square, move.promotion || undefined);
}

export interface PromotionChoice {
    /** What is sent as the promotion of a move */
    value: string;
    /** The piece type to draw */
    type: string;
    name: string;
    custom: boolean;
    definition?: any;
}

/** The pieces a pawn can become: the four standard ones and the custom pieces the engine accepts. */
export function getPromotionChoices(board: BoardClass, customPieces: any[] | undefined | null): PromotionChoice[] {
    const choices: PromotionChoice[] = [
        { value: 'q', type: 'queen', name: 'Queen', custom: false },
        { value: 'r', type: 'rook', name: 'Rook', custom: false },
        { value: 'b', type: 'bishop', name: 'Bishop', custom: false },
        { value: 'n', type: 'knight', name: 'Knight', custom: false },
    ];
    for (const cp of customPieces || []) {
        if (!cp?.id) continue;
        if (STANDARD_TYPES.includes(String(cp.name || '').toLowerCase())) continue;
        if (board.resolvePromotionType(cp.id) === null) continue;
        choices.push({ value: cp.id, type: cp.name || cp.id, name: cp.name || cp.id, custom: true, definition: cp });
    }
    return choices;
}

/**
 * Whether the player has to pick a piece for this move: a pawn of theirs reaches the last row on a
 * move the engine allows. `validate` false (moves are not checked) asks for every such pawn move.
 */
export function needsPromotionChoice(game: Game, from: Square, to: Square, validate: boolean): boolean {
    const board = game.getBoard();
    if (!board.isPromotionMove(from, to)) return false;
    if (!validate) return true;
    const piece = board.getPiece(from);
    if (!piece) return false;
    return game.getLegalMoves(piece.color).some(m => m.from === from && m.to === to);
}

// ---------------------------------------------------------------------------------------------
// Results
// ---------------------------------------------------------------------------------------------

export type Outcome =
    | { kind: 'checkmate'; winner: Color }
    | { kind: 'stalemate' }
    | { kind: 'draw'; reason: DrawReason | null }
    | { kind: 'king-lost'; winner: Color | null }
    | { kind: 'ended' };

const other = (c: Color): Color => (c === 'white' ? 'black' : 'white');

/** How the game stands after a move or an answer, or null while it goes on. */
export function getOutcome(game: Game, serverStatus?: string): Outcome | null {
    const status = game.getGameStatus();
    if (status === 'checkmate') return { kind: 'checkmate', winner: other(game.getTurn()) };
    if (status === 'stalemate') return { kind: 'stalemate' };
    if (status === 'king-lost') return { kind: 'king-lost', winner: game.getWinner() };
    if (status === 'draw') return { kind: 'draw', reason: game.getDrawReason() };
    // The server declared the game ended but this engine disagrees: the server is the authority
    if (serverStatus === 'ended') return { kind: 'ended' };
    return null;
}

export interface GameEnd {
    /** From the point of view of the player: won, lost, drawn, or unknown for a spectator */
    result: 'win' | 'loss' | 'draw' | 'ended';
    reason: 'resigned' | 'checkmate' | 'stalemate' | 'custom' | 'other';
}

/** What a game_ended event of the server means for this player. */
export function describeGameEnded(data: { result?: string; reason?: string } | null | undefined, myColor: Color | null): GameEnd {
    const raw = String(data?.reason ?? '').toLowerCase();
    const reason: GameEnd['reason'] =
        raw.includes('resign') ? 'resigned'
        : raw.includes('checkmate') ? 'checkmate'
        : raw.includes('stalemate') ? 'stalemate'
        : raw.includes('custom') ? 'custom'
        : 'other';
    const result = data?.result;
    if (result === '0') return { result: 'draw', reason };
    const winner: Color | null = result === 'w' ? 'white' : result === 'b' ? 'black' : null;
    if (!winner || !myColor) return { result: 'ended', reason };
    return { result: winner === myColor ? 'win' : 'loss', reason };
}
