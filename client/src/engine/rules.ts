import { Square } from './types';
import { BoardClass as Board } from './board';
import { CustomPiece, Piece } from './piece';
import type { Board as VectorGrid } from './vectorNotation';
import { BLOCKED } from './vectorNotation';
import { toCoords, toSquare } from './utils';
import { EffectExecutor } from './effects';

type Attacker = { square: Square, piece: Piece };

/**
 * What one run of questions about an unchanging board (all legal moves of a side, or just one
 * move) shares, so that it is worked out once: the squares in their order, the vector grid
 * the custom pieces read, the pieces of each side and whether moves can be simulated in place.
 */
class Scope {
    private squares?: Square[];
    private index?: Map<Square, number>;
    private vectorGrid?: VectorGrid;
    private sides: Partial<Record<'white' | 'black', Attacker[]>> = {};
    private simpleMoves?: boolean;
    private kingSquares: Partial<Record<'white' | 'black', Square[]>> = {};

    constructor(private board: Board) {}

    getSquares(): Square[] {
        return this.squares ??= Object.keys(this.board.getSquares()) as Square[];
    }

    getIndex(): Map<Square, number> {
        if (!this.index) {
            this.index = new Map();
            this.getSquares().forEach((s, i) => this.index!.set(s, i));
        }
        return this.index;
    }

    getGrid(): VectorGrid {
        return this.vectorGrid ??= CustomPiece.vectorGrid(this.board);
    }

    /** The pieces of a side that stand on playable squares (the ones that attack). */
    getPieces(color: 'white' | 'black'): Attacker[] {
        let list = this.sides[color];
        if (!list) {
            list = [];
            for (const square of this.getSquares()) {
                const piece = this.board.getPiece(square);
                if (piece && piece.color === color && this.board.isActive(square)) list.push({ square, piece });
            }
            this.sides[color] = list;
        }
        return list;
    }

    getKings(color: 'white' | 'black'): Square[] {
        let kings = this.kingSquares[color];
        if (!kings) {
            kings = [];
            for (const square of this.getSquares()) {
                const piece = this.board.getPiece(square);
                if (piece && piece.type.toLowerCase() === 'king' && piece.color === color) kings.push(square);
            }
            this.kingSquares[color] = kings;
        }
        return kings;
    }

    /**
     * True when a move changes nothing but the pieces on the squares involved: no square or piece
     * has logic, nothing shares a square and no piece waits on a cooldown (that ticks down after
     * a move). Such a move can be tried on the board itself and taken back.
     */
    canSimulateInPlace(): boolean {
        if (this.simpleMoves === undefined) {
            const board = this.board;
            let simple = board.gridType === 'square'
                && Object.keys(board.squareLogic).length === 0
                && Object.keys(board.getAllSharedPieces()).length === 0;
            for (const square of simple ? this.getSquares() : []) {
                const piece = board.getPiece(square);
                if (piece instanceof CustomPiece && (piece.logic.length > 0 || piece.variables['cooldown'] > 0)) {
                    simple = false;
                    break;
                }
            }
            this.simpleMoves = simple;
        }
        return this.simpleMoves;
    }
}

export class ValidatorClass {
    private board: Board;

    constructor(board: Board) {
        this.board = board;
    }

    /** Whether `piece` attacks `square`; `grid` is the vector grid of `board` when the caller has one. */
    private pieceAttacks(piece: Piece, square: Square, board: Board, grid?: VectorGrid): boolean {
        return piece instanceof CustomPiece ? piece.canAttack(square, board, grid) : piece.canAttack(square, board);
    }

    private isSquareAttacked(square: Square, attackerColor: 'white' | 'black', board: Board, scope?: Scope): boolean {
        if (scope) {
            const attackers = scope.getPieces(attackerColor);
            const grid = attackers.some(a => a.piece instanceof CustomPiece) ? scope.getGrid() : undefined;
            return attackers.some(({ piece }) => this.pieceAttacks(piece, square, board, grid));
        }
        const squares = board.getSquares();
        for (const s in squares) {
            const piece = squares[s as Square];
            if (piece && piece.color === attackerColor && board.isActive(s as Square)) {
                if (piece.canAttack(square, board)) {
                    return true;
                }
            }
        }
        return false;
    }

    private _pieceMove(from: Square, to: Square, scope?: Scope): boolean {
        const piece = this.board.getPiece(from);
        if (!piece) {
            return false;
        }
        // [RESEARCH] This delegates move validation to the individual piece classes.
        // For CustomPiece, this will trigger the custom rules defined in the Piece Editor.
        if (scope && piece instanceof CustomPiece) return piece.isValidMove(from, to, this.board, scope.getGrid());
        return piece.isValidMove(from, to, this.board);
    }

    private _isEnPassant(from: Square, to: Square): boolean {
        return this.board.getEnPassantVictim(from, to) !== null;
    }

    private _isCastling(from: Square, to: Square, scope?: Scope): boolean {
        const piece = this.board.getPiece(from);
        if (!piece || !this.board.findCastlingRook(piece, from, to)) {
            return false;
        }

        const fromCoords = toCoords(from);
        const diffX = toCoords(to)[0] - fromCoords[0];
        const attackerColor = piece.color === 'white' ? 'black' : 'white';
        // The king may not castle out of, through or into check
        if (this.isSquareAttacked(from, attackerColor, this.board, scope)) {
            return false;
        }
        for (let i = 1; i <= Math.abs(diffX); i++) {
            const square = toSquare([fromCoords[0] + i * (diffX > 0 ? 1 : -1), fromCoords[1]], this.board.gridType === 'square');
            if (this.isSquareAttacked(square, attackerColor, this.board, scope)) {
                return false;
            }
        }

        return true;
    }

    /**
     * Layered legality check:
     * 1. Structural (topology, multi-cell collision)
     * 2. Rule-based (disabled squares, cooldowns)
     * 3. Trigger vetoes (cancelMove effects)
     */
    isLegal(from: Square, to: Square, promotion?: string, effectExecutor?: EffectExecutor): boolean {
        return this.isLegalIn(from, to, promotion, effectExecutor, new Scope(this.board), false);
    }

    private isLegalIn(from: Square, to: Square, promotion: string | undefined, effectExecutor: EffectExecutor | undefined, scope: Scope, moveKnown: boolean): boolean {
        // Layer 1: Structural checks
        if (!this.isStructurallyLegal(from, to)) {
            return false;
        }
        
        // Layer 2: Rule-based checks
        if (!this.isRuleLegal(from, to, promotion, scope, moveKnown)) {
            return false;
        }
        
        // Layer 3: Trigger vetoes (check if triggers cancel the move)
        if (effectExecutor && this.isTriggerVetoed(from, to, effectExecutor)) {
            return false;
        }
        
        return true;
    }
    
    /**
     * Layer 1: Structural legality
     * - Topology valid
     * - Multi-cell collision check
     * - Target square active
     */
    private isStructurallyLegal(from: Square, to: Square): boolean {
        const piece = this.board.getPiece(from);
        if (!piece || piece.color !== this.board.getTurn()) {
            return false;
        }

        if (!this.board.isActive(to)) {
            return false;
        }
        
        // Multi-cell collision: check if all cells fit
        if (piece instanceof CustomPiece && piece.shape && piece.shape.extensions.length > 0) {
            if (!piece.canFitAt(to, this.board)) {
                return false;
            }
        }
        
        return true;
    }
    
    /**
     * Layer 2: Rule-based legality
     * - Disabled squares
     * - Cooldowns
     * - Standard chess rules (castling, en passant)
     * - King safety
     * `moveKnown`: the caller got `to` from the piece's own list of moves, so it is known to follow
     * the piece's move rules.
     */
    private isRuleLegal(from: Square, to: Square, promotion: string | undefined, scope: Scope, moveKnown: boolean): boolean {
        const piece = this.board.getPiece(from);
        if (!piece) return false;
        
        // Check if target square is disabled
        const toState = this.board.getSquareState(to);
        if (toState.disabled) {
            return false;
        }
        
        // Check cooldown for custom pieces
        if (piece instanceof CustomPiece) {
            if (piece.variables['cooldown'] && piece.variables['cooldown'] > 0) {
                return false;
            }
        }

        const castling = this._isCastling(from, to, scope);
        // A king whose logic moves it on (a slide) can end up somewhere else than the square it
        // castled to, so that case goes through the same simulated move as every other move below.
        const movesOn = piece instanceof CustomPiece && piece.logic.length > 0;
        if (castling && !movesOn) {
            return true;
        }

        if (!castling && !moveKnown && !this._pieceMove(from, to, scope) && !this._isEnPassant(from, to)) {
            return false;
        }

        const safe = this.isKingSafeAfterInPlace(piece, from, to, promotion, scope);
        if (safe !== null) return safe;

        const tempBoard = this.board.clone();
        const moveSuccess = tempBoard.simulateMove(from, to, promotion);
        
        // If the move itself failed (e.g. blocked by logic), it's not legal
        if (!moveSuccess) {
            return false;
        }

        const kingSquare = this.findKing(piece.color, tempBoard);
        if (!kingSquare) {
            // If No King exists, we don't enforce King safety (allows pieces to move in testing or King-less variants).
            // But a king that was there and is gone after the move (slid off the board, exploded) is a lost king.
            return !this.findKing(piece.color, this.board);
        }

        const attackerColor = piece.color === 'white' ? 'black' : 'white';
        return !this.isSquareAttacked(kingSquare, attackerColor, tempBoard, new Scope(tempBoard));
    }

    /**
     * What the clone-and-play check below answers, worked out by playing the move on this very
     * board and taking it back, for a board whose moves change nothing but the pieces involved
     * (see Scope.canSimulateInPlace). Null when the move is not one of those.
     */
    private isKingSafeAfterInPlace(piece: Piece, from: Square, to: Square, promotion: string | undefined, scope: Scope): boolean | null {
        const board = this.board;
        const color = piece.color;
        if (!scope.canSimulateInPlace() || scope.getKings(color).length > 1) return null;
        // A piece promoted to one that has logic runs it
        if (board.isPromotionMove(from, to)) {
            const type = board.resolvePromotionType(promotion);
            if (!type) return false;
            if (board.pieceDefinitions.some(d => d.logic && (!Array.isArray(d.logic) || d.logic.length > 0))) return null;
        }
        const destination = board.getPiece(to);
        if (destination && destination.color === color) return false;

        const attackerColor = color === 'white' ? 'black' : 'white';
        const attackers = scope.getPieces(attackerColor);
        const grid = attackers.some(a => a.piece instanceof CustomPiece) ? scope.getGrid() : undefined;

        // Undo information
        const squareUndo: Array<[Square, Piece | null]> = [];
        const positionUndo: Array<[Piece, Square]> = [];
        const cellUndo: Array<[number, number, string | null]> = [];
        const put = (square: Square, value: Piece | null) => {
            squareUndo.push([square, board.getPiece(square)]);
            board.setPiece(square, value);
            if (grid) {
                const [x, y] = toCoords(square);
                const row = grid[y];
                if (row && x >= 0 && x < row.length && row[x] !== BLOCKED) {
                    cellUndo.push([x, y, row[x]]);
                    row[x] = value ? value.color : null;
                }
            }
        };
        const relocate = (moved: Piece, square: Square) => {
            positionUndo.push([moved, moved.position]);
            moved.position = square;
        };

        try {
            if (destination) put(to, null);
            // Found before the king leaves, as the move itself does
            const castlingRook = board.findCastlingRook(piece, from, to);
            const victimSquare = board.getEnPassantVictim(from, to);
            const captured = new Set<Square>();
            if (destination) captured.add(to);
            put(to, piece);
            put(from, null);
            relocate(piece, to);
            if (victimSquare) {
                captured.add(victimSquare);
                put(victimSquare, null);
            }
            if (castlingRook) {
                const rook = board.getPiece(castlingRook);
                if (rook) {
                    const rookTo = toSquare([(toCoords(from)[0] + toCoords(to)[0]) / 2, toCoords(from)[1]], true);
                    put(castlingRook, null);
                    put(rookTo, rook);
                    relocate(rook, rookTo);
                }
            }

            const kingSquare = piece.type.toLowerCase() === 'king' ? to : scope.getKings(color)[0];
            // Without a king there is no king safety to enforce (the side never had one)
            if (!kingSquare) return true;
            return !attackers.some(({ square, piece: attacker }) =>
                !captured.has(square) && this.pieceAttacks(attacker, kingSquare, board, grid));
        } finally {
            for (let i = squareUndo.length - 1; i >= 0; i--) board.setPiece(squareUndo[i][0], squareUndo[i][1]);
            for (let i = positionUndo.length - 1; i >= 0; i--) positionUndo[i][0].position = positionUndo[i][1];
            for (let i = cellUndo.length - 1; i >= 0; i--) {
                const [x, y, value] = cellUndo[i];
                grid![y][x] = value;
            }
        }
    }
    
    /**
     * Layer 3: Trigger vetoes
     * - Execute pre-move triggers
     * - Check for cancelMove effects
     */
    private isTriggerVetoed(from: Square, to: Square, effectExecutor: EffectExecutor): boolean {
        const piece = this.board.getPiece(from);
        if (!piece || !(piece instanceof CustomPiece)) {
            return false; // No triggers to check
        }
        
        // Reset cancellation flag
        effectExecutor.resetCancellation();
        
        // Execute pre-move logic to check for vetoes
        const context = {
            from,
            to,
            prevented: false,
            movePrevented: false
        };
        
        piece.executeLogic('on-move', context, this.board);
        
        // Process pre-move phase effects
        effectExecutor.processPhase('pre-move', this.board);
        
        // Check if move was cancelled
        return effectExecutor.wasMoveCancelled() || context.movePrevented;
    }

    isInCheck(color: 'white' | 'black'): boolean {
        const kingSquare = this.findKing(color, this.board);
        if (!kingSquare) return false;
        const attackerColor = color === 'white' ? 'black' : 'white';
        return this.isSquareAttacked(kingSquare, attackerColor, this.board, new Scope(this.board));
    }

    /** Tells every legal move of `color` to `visit`, in board order, until `visit` returns true. */
    private forEachLegalMove(color: 'white' | 'black', visit: (move: { from: Square, to: Square }) => boolean | void): void {
        // Only the side to move has moves
        if (this.board.getTurn() !== color) return;
        const scope = new Scope(this.board);
        const squares = scope.getSquares();

        for (const from of squares) {
            const piece = this.board.getPiece(from);
            if (!piece || piece.color !== color) continue;

            let targets: Square[] = squares;
            let known: Set<Square> | null = null;
            const listed = piece instanceof CustomPiece ? piece.getMoveTargets(from, this.board, scope.getGrid()) : null;
            if (listed) {
                // Only the squares the piece's moves reach, and the ones a king castles to
                known = new Set(listed);
                const index = scope.getIndex();
                const extra = new Set(listed);
                if (piece.type.toLowerCase() === 'king') {
                    const [x, y] = toCoords(from);
                    for (const dx of [-2, 2]) {
                        const square = toSquare([x + dx, y], true);
                        if (index.has(square)) extra.add(square);
                    }
                }
                targets = [...extra].filter(s => index.has(s)).sort((a, b) => index.get(a)! - index.get(b)!);
            }

            for (const to of targets) {
                if (this.isLegalIn(from, to, undefined, undefined, scope, known !== null && known.has(to))) {
                    if (visit({ from, to })) return;
                }
            }
        }
    }

    getLegalMoves(color: 'white' | 'black'): { from: Square, to: Square }[] {
        const legalMoves: { from: Square, to: Square }[] = [];
        this.forEachLegalMove(color, move => { legalMoves.push(move); });
        return legalMoves;
    }

    /** Whether `color` has a legal move: stops at the first one, unlike getLegalMoves. */
    hasLegalMove(color: 'white' | 'black'): boolean {
        let found = false;
        this.forEachLegalMove(color, () => (found = true));
        return found;
    }

    private findKing(color: 'white' | 'black', board: Board): Square | null {
        const squares = board.getSquares();
        for (const s in squares) {
            const piece = squares[s as Square];
            if (piece && piece.type.toLowerCase() === 'king' && piece.color === color) {
                return s as Square;
            }
        }
        return null;
    }
}
