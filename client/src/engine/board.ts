import { Square, SquareState } from './types';
import { Piece, Pawn, Rook, Knight, Bishop, Queen, King, CustomPiece } from './piece';
import { BoardStateManager } from './state';
import { toCoords, toSquare, clampBoardSize } from './utils';
import { GridType } from '../lib/grid/GridType';
import { SquareGrid } from '../lib/grid/SquareGrid';
import { HexGrid } from '../lib/grid/HexGrid';
import { SquareLogicRunner, SquareLogic } from './logic/SquareLogicRunner';
import { BoardTopology } from './topology';
import { EffectExecutor } from './effects';
import { LogicRunner } from './logic/LogicRunner';
import { positionKey } from './draw';

// The standard game screens send a promotion as its chess letter
const PROMOTION_CODES: Record<string, string> = { q: 'Queen', r: 'Rook', b: 'Bishop', n: 'Knight' };
// What a pawn may become when no custom piece of that name exists (a project's own piece may
// replace any of these, but never the king or the pawn)
const PROMOTION_TYPES = ['queen', 'rook', 'bishop', 'knight'];

/** A custom piece as the project stores it. */
export interface PieceDefinition {
    id?: string;
    name?: string;
    rules?: any;
    moves?: any;
    logic?: any;
    pixelsWhite?: string[][];
    pixelsBlack?: string[][];
    imageWhite?: string;
    imageBlack?: string;
}

export class BoardClass {
    private stateManager: BoardStateManager;
    public readonly width: number;
    public readonly height: number;
    public gridType: 'square' | 'hex';
    private grid: GridType;
    private effectListeners: ((effect: { type: string, position: Square, params?: Record<string, any> }) => void)[] = [];
    public squareLogic: Record<Square, SquareLogic> = {};
    private squareStates: Record<Square, SquareState> = {}; // Runtime square state
    public topology?: BoardTopology; // For serialization support
    // The project's custom pieces, so that logic (clone) can put new ones on the board
    public pieceDefinitions: PieceDefinition[] = [];
    /** Set by the first "win" piece logic announces; the game server ends the game on it. */
    public winner?: 'white' | 'black';
    /** The side whose king is gone (it had one before), or 'both'. A side without a king has lost. */
    public lostKing?: 'white' | 'black' | 'both';
    private kingColors = new Set<'white' | 'black'>();
    // The positions reached by the moves played here (see draw.ts) and the moves since a pawn
    // moved or something was captured, for the draw by repetition and by the 50-move rule
    private positionHistory: string[] = [];
    private halfmoveClock = 0;
    // Set while simulateMove plays a move: nothing is saved for undo
    private simulating = false;

    constructor(initialPieces?: Record<Square, Piece | null>, activeSquares?: Square[], width: number = 8, height: number = 8, gridType: 'square' | 'hex' = 'square', squareLogic?: Record<Square, SquareLogic>) {
        this.width = width = clampBoardSize(width);
        this.height = height = clampBoardSize(height);
        this.gridType = gridType;
        this.grid = gridType === 'hex' ? new HexGrid() : new SquareGrid();
        const squares = this.ensureAllSquares(
            initialPieces || this.setupInitialBoard(),
            width, height, gridType, activeSquares
        );
        this.stateManager = new BoardStateManager(squares, activeSquares);
        if (squareLogic) this.squareLogic = squareLogic;
    }

    addEffectListener(fn: (effect: { type: string, position: Square, params?: Record<string, any> }) => void) {
        this.effectListeners.push(fn);
    }

    removeEffectListener(fn: (effect: { type: string, position: Square, params?: Record<string, any> }) => void) {
        this.effectListeners = this.effectListeners.filter(l => l !== fn);
    }

    triggerEffect(type: string, position: Square, params?: Record<string, any>) {
        if (type === 'win') this.winner = this.winner || ((position as string) === 'white_win' ? 'white' : 'black');
        this.effectListeners.forEach(fn => fn({ type, position, params }));
    }

    getGrid(): GridType {
        return this.grid;
    }

    isActive(square: Square): boolean {
        return this.stateManager.isActive(square);
    }

    /** True for a square that is part of the board, whether it is switched off or not. */
    isOnBoard(square: Square): boolean {
        return this.stateManager.hasSquare(square);
    }

    setActive(square: Square, active: boolean) {
        this.stateManager.setActive(square, active);
    }

    /**
     * Get the runtime state of a square.
     */
    getSquareState(square: Square): SquareState {
        if (!this.squareStates[square]) {
            this.squareStates[square] = {
                tags: new Set<string>(),
                disabled: false,
                customProps: {}
            };
        }
        return this.squareStates[square];
    }

    /**
     * Set the runtime state of a square.
     */
    setSquareState(square: Square, state: SquareState) {
        this.squareStates[square] = state;
    }

    /**
     * Guarantee the square map has an entry for every cell of the board.
     *
     * Callers such as the play board build `initialPieces` with only the
     * occupied squares. The engine — legal-move generation, attack scans,
     * king lookup — assumes `getSquares()` enumerates the whole board, so any
     * square missing from the map is invisible (e.g. as a move destination),
     * which made move generation return nothing and the game report an
     * instant checkmate/stalemate. Backfill the gaps with `null`.
     */
    private ensureAllSquares(
        provided: Record<Square, Piece | null>,
        width: number,
        height: number,
        gridType: 'square' | 'hex',
        activeSquares?: Square[],
    ): Record<Square, Piece | null> {
        const full: Record<Square, Piece | null> = {};

        // Every cell of the generated grid.
        for (let y = 0; y < height; y++) {
            for (let x = 0; x < width; x++) {
                full[toSquare([x, y], gridType === 'square')] = null;
            }
        }

        // Explicitly-active squares that fall outside the generated bounds
        // (custom topologies can place squares anywhere).
        if (activeSquares) {
            for (const sq of activeSquares) {
                if (!(sq in full)) full[sq] = null;
            }
        }

        // Real contents win over the backfilled nulls.
        for (const sq in provided) {
            full[sq as Square] = provided[sq as Square];
        }

        return full;
    }

    private setupInitialBoard(): Record<Square, Piece | null> {
        const squares: Partial<Record<Square, Piece>> = {};

        // Place Pawns
        for (let i = 0; i < 8; i++) {
            const file = String.fromCharCode('a'.charCodeAt(0) + i);
            squares[`${file}2`] = new Pawn(`${file}2_w_pawn`, 'white', `${file}2`);
            squares[`${file}7`] = new Pawn(`${file}7_b_pawn`, 'black', `${file}7`);
        }

        // Place Rooks, Knights, Bishops
        squares['a1'] = new Rook('a1_w_rook', 'white', 'a1');
        squares['h1'] = new Rook('h1_w_rook', 'white', 'h1');
        squares['a8'] = new Rook('a8_b_rook', 'black', 'a8');
        squares['h8'] = new Rook('h8_b_rook', 'black', 'h8');

        squares['b1'] = new Knight('b1_w_knight', 'white', 'b1');
        squares['g1'] = new Knight('g1_w_knight', 'white', 'g1');
        squares['b8'] = new Knight('b8_b_knight', 'black', 'b8');
        squares['g8'] = new Knight('g8_b_knight', 'black', 'g8');

        squares['c1'] = new Bishop('c1_w_bishop', 'white', 'c1');
        squares['f1'] = new Bishop('f1_w_bishop', 'white', 'f1');
        squares['c8'] = new Bishop('c8_b_bishop', 'black', 'c8');
        squares['f8'] = new Bishop('f8_b_bishop', 'black', 'f8');

        // Place Queens and Kings
        squares['d1'] = new Queen('d1_w_queen', 'white', 'd1');
        squares['d8'] = new Queen('d8_b_queen', 'black', 'd8');
        squares['e1'] = new King('e1_w_king', 'white', 'e1');
        squares['e8'] = new King('e8_b_king', 'black', 'e8');

        // Fill empty squares for 8x8 default
        const allSquares: Record<Square, Piece | null> = {};
        for (let col = 0; col < 8; col++) {
            for (let row = 0; row < 8; row++) {
                const square = `${String.fromCharCode('a'.charCodeAt(0) + col)}${row + 1}`;
                allSquares[square] = squares[square] || null;
            }
        }
        return allSquares;
    }

    /** The custom piece called `type` (by name or id), else by name in any letter case. */
    findPieceDefinition(type: string): PieceDefinition | undefined {
        const lower = type.toLowerCase();
        return this.pieceDefinitions.find(d => d.name === type || d.id === type)
            || this.pieceDefinitions.find(d => d.name?.toLowerCase() === lower);
    }

    /** A new piece of a standard type or of one of the project's custom pieces. */
    createPiece(id: string, type: string, color: 'white' | 'black', square: Square): Piece | null {
        const definition = this.findPieceDefinition(type);
        if (!definition) return Piece.createStandard(id, type, color, square);

        const name = definition.name || type;
        const piece = Piece.create(id, name, color, square, definition.rules || definition.moves || [], definition.logic || [], name);
        if (piece instanceof CustomPiece) {
            piece.pixelsWhite = definition.pixelsWhite;
            piece.pixelsBlack = definition.pixelsBlack;
            piece.image = color === 'white' ? definition.imageWhite : definition.imageBlack;
        }
        return piece;
    }

    getPiece(square: Square): Piece | null {
        return this.stateManager.getPiece(square) as Piece | null;
    }

    getSharedPieces(square: Square): Piece[] {
        return this.stateManager.getSharedPieces(square) as Piece[];
    }

    getAllSharedPieces(): Record<Square, Piece[]> {
        return this.stateManager.getAllSharedPieces() as Record<Square, Piece[]>;
    }

    findNearestEmptySquare(target: Square): Square | null {
        const [targetX, targetY] = toCoords(target);
        const useAlgebraic = !target.includes(',');
        
        if (this.gridType === 'hex') {
            for (let d = 1; d < Math.max(this.width, this.height); d++) {
                let q = targetX;
                let r = targetY + d; 
                
                const directions = [
                    {dq: 1, dr: -1}, {dq: 0, dr: -1}, {dq: -1, dr: 0},
                    {dq: -1, dr: 1}, {dq: 0, dr: 1}, {dq: 1, dr: 0}
                ];

                for (const dir of directions) {
                    for (let i = 0; i < d; i++) {
                        const sq = `${q},${r}` as Square;
                        if (this.isOnBoard(sq) && this.isActive(sq) && this.getPiece(sq) === null) {
                            return sq;
                        }
                        q += dir.dq;
                        r += dir.dr;
                    }
                }
            }
            return null;
        }

        // Square spiral search
        for (let d = 1; d < Math.max(this.width, this.height); d++) {
            for (let dx = -d; dx <= d; dx++) {
                for (let dy = -d; dy <= d; dy++) {
                    if (Math.abs(dx) !== d && Math.abs(dy) !== d) continue;
                    
                    const x = targetX + dx;
                    const y = targetY + dy;
                    
                    const sq = toSquare([x, y], useAlgebraic);
                    if (this.isOnBoard(sq) && this.isActive(sq) && this.getPiece(sq) === null) {
                        return sq;
                    }
                }
            }
        }
        return null;
    }

    isPromotionMove(from: Square, to: Square): boolean {
        const piece = this.getPiece(from);
        if (!piece || piece.type.toLowerCase() !== 'pawn') return false;

        const coords = toCoords(to);
        const toRow = coords[1];

        if (this.gridType === 'square') {
            return (piece.color === 'white' && toRow === this.height - 1) ||
                   (piece.color === 'black' && toRow === 0);
        } else {
            // Hex grid: check if the next step in the forward direction is outside active squares
            const dr = piece.color === 'white' ? -1 : 1;
            const nextSquare = toSquare([coords[0], toRow + dr], false);
            return !this.isOnBoard(nextSquare) || !this.isActive(nextSquare);
        }
    }

    /**
     * The piece type a promotion asks for, as createPiece wants it: a chess letter or a name of a
     * standard piece, or of one of the project's custom pieces. Nothing asked for means a queen.
     * Null for anything else (a king, a pawn, a piece that does not exist).
     */
    resolvePromotionType(promotion?: string): string | null {
        if (promotion === undefined || promotion === null || promotion === '') return 'Queen';
        if (typeof promotion !== 'string') return null;
        const lower = promotion.toLowerCase();
        if (PROMOTION_CODES[lower]) return PROMOTION_CODES[lower];
        if (PROMOTION_TYPES.includes(lower)) return lower.charAt(0).toUpperCase() + lower.slice(1);
        const definition = this.findPieceDefinition(promotion);
        if (definition) {
            const name = (definition.name || promotion).toLowerCase();
            if (name !== 'king' && name !== 'pawn') return promotion;
        }
        return null;
    }

    /**
     * A pawn for en passant and the 50-move rule: by type, like castling goes by "king", so a custom
     * piece called Pawn (a preset pawn, say) takes and is taken en passant like a standard one.
     */
    private isPlainPawn(piece: Piece | null): boolean {
        return !!piece && piece.type.toLowerCase() === 'pawn';
    }

    /**
     * The square of the pawn a pawn captures by moving from `from` to `to` en passant, or null
     * when this is no en passant capture: the other pawn must stand beside the capturing one
     * and have just moved two squares.
     */
    getEnPassantVictim(from: Square, to: Square): Square | null {
        const piece = this.getPiece(from);
        if (this.gridType !== 'square' || !this.isPlainPawn(piece) || this.getPiece(to) !== null) return null;

        const [fromX, fromY] = toCoords(from);
        const [toX, toY] = toCoords(to);
        const direction = piece!.color === 'white' ? 1 : -1;
        if (Math.abs(toX - fromX) !== 1 || toY - fromY !== direction) return null;

        const victimSquare = toSquare([toX, fromY], true);
        const victim = this.getPiece(victimSquare);
        if (!victim || victim.color === piece!.color || !this.isPlainPawn(victim)) return null;

        const lastMove = this.getHistory()[this.getHistory().length - 1];
        if (lastMove && lastMove.pieceId === victim.id && lastMove.to === victimSquare
            && Math.abs(toCoords(lastMove.from)[1] - toCoords(lastMove.to)[1]) === 2) {
            return victimSquare;
        }
        return null;
    }

    /**
     * The square of the rook a king castles with when it moves from `from` to `to` (two squares
     * along its rank), or null. The first piece found on that side of the rank must be an unmoved
     * rook of the king's color at least three squares away, so everything between them is empty
     * and the king's square to land on is free. Works on boards of any width.
     */
    findCastlingRook(king: Piece, from: Square, to: Square): Square | null {
        if (this.gridType !== 'square' || king.hasMoved || king.type.toLowerCase() !== 'king') return null;

        const [fromX, fromY] = toCoords(from);
        const [toX, toY] = toCoords(to);
        if (fromY !== toY || Math.abs(toX - fromX) !== 2) return null;
        // Only a king on its own back rank castles
        if (fromY !== (king.color === 'white' ? 0 : this.height - 1)) return null;

        const direction = toX > fromX ? 1 : -1;
        for (let x = fromX + direction; x >= 0 && x < this.width; x += direction) {
            const square = toSquare([x, fromY], true);
            if (!this.isOnBoard(square) || !this.isActive(square)) return null;
            const found = this.getPiece(square);
            if (!found) {
                if (this.getSharedPieces(square).length > 0) return null;
                continue;
            }
            const isUnmovedRook = found.color === king.color && found.type.toLowerCase() === 'rook' && !found.hasMoved;
            return isUnmovedRook && Math.abs(x - fromX) >= 3 ? square : null;
        }
        return null;
    }

    /** The last move ended on another square than the one it was played to (a piece slid on). */
    retargetLastMove(to: Square) {
        this.stateManager.retargetLastMove(to);
    }

    /**
     * Plays a move. Logic triggered by the move queues effects (kill, transform, explode, slide...)
     * on an executor that belongs to this one move; they are run in order while the move is
     * played, so the board is always changed through them and never halfway.
     */
    movePiece(from: Square, to: Square, promotion?: string, force: boolean = false): boolean {
        const executor = new EffectExecutor();
        const previous = LogicRunner.getEffectExecutor();
        LogicRunner.setEffectExecutor(executor);

        // Kept for the draw rules and the king check below
        this.noteKings();
        if (this.positionHistory.length === 0) this.positionHistory.push(positionKey(this));
        const mover = this.getPiece(from);
        const resetsClock = this.isPlainPawn(mover);
        const piecesBefore = this.countPieces();
        try {
            const moved = this.performMove(from, to, promotion, force, executor);
            if (moved) {
                this.halfmoveClock = resetsClock || this.countPieces() < piecesBefore ? 0 : this.halfmoveClock + 1;
                this.positionHistory.push(positionKey(this));
                this.updateKingStatus();
            }
            return moved;
        } finally {
            LogicRunner.setEffectExecutor(previous);
        }
    }

    /**
     * Plays a move on this board only to see what it does, so nothing is kept for it: no undo
     * snapshot, no position for the repetition rule and no half-move clock. Meant for a copy of
     * the board (clone) that is thrown away afterwards. Same result as movePiece.
     */
    simulateMove(from: Square, to: Square, promotion?: string): boolean {
        const executor = new EffectExecutor();
        const previous = LogicRunner.getEffectExecutor();
        LogicRunner.setEffectExecutor(executor);
        this.simulating = true;
        try {
            return this.performMove(from, to, promotion, false, executor);
        } finally {
            this.simulating = false;
            LogicRunner.setEffectExecutor(previous);
        }
    }

    private countPieces(): number {
        let count = 0;
        const squares = this.getSquares();
        for (const s in squares) {
            if (squares[s]) count++;
            count += this.getSharedPieces(s).length;
        }
        return count;
    }

    /** Remembers which sides have a king: only a side that had one can lose it. */
    noteKings(): void {
        const squares = this.getSquares();
        for (const s in squares) {
            const piece = squares[s];
            if (piece && piece.type.toLowerCase() === 'king') this.kingColors.add(piece.color);
        }
    }

    /**
     * A side whose king is gone has lost. The other side wins, announced like any "win" of piece
     * logic (a "win" effect, `winner`); when both kings are gone there is no winner.
     */
    updateKingStatus(): void {
        if (this.lostKing) return;
        const alive = new Set<string>();
        const squares = this.getSquares();
        for (const s in squares) {
            const piece = squares[s];
            if (piece && piece.type.toLowerCase() === 'king') alive.add(piece.color);
        }
        const missing = [...this.kingColors].filter(color => !alive.has(color));
        if (missing.length === 0) return;
        if (missing.length > 1) {
            this.lostKing = 'both';
            return;
        }
        this.lostKing = missing[0];
        this.triggerEffect('win', (missing[0] === 'white' ? 'black_win' : 'white_win') as Square);
    }

    /** Moves since a pawn last moved or a piece was captured (the 50-move rule counts 100 of them). */
    getHalfmoveClock(): number {
        return this.halfmoveClock;
    }

    /** How often the current position (pieces, side to move, castling and en passant chances) has occurred. */
    getPositionRepetitions(): number {
        const key = positionKey(this);
        return Math.max(1, this.positionHistory.filter(k => k === key).length);
    }

    /** Sets whose turn it is (loading a saved game). */
    setTurn(turn: 'white' | 'black') {
        this.stateManager.turn = turn;
    }

    private performMove(from: Square, to: Square, promotion: string | undefined, force: boolean, executor: EffectExecutor): boolean {
        const piece = this.getPiece(from);
        // The promotion comes from the player: a pawn reaching the far row becomes a queen unless
        // it asks for another allowed piece, and anything else asked for rejects the move.
        // (A move that is only replayed, like an opponent's, never fails on it.)
        let promotionType: string | null = null;
        if (piece && this.isPromotionMove(from, to)) {
            promotionType = this.resolvePromotionType(promotion) ?? (force ? 'Queen' : null);
            if (!promotionType) {
                console.warn(`[Engine] Move rejected: ${promotion} is not a piece to promote to`);
                return false;
            }
        }
        if (piece) {
            this.saveSnapshot(); // Save state before any potential logic execution or move

            let destinationPiece = this.getPiece(to);
            // Also consider shared pieces at the destination for capture detection
            const sharedAtDest = this.getSharedPieces(to);

            if (!force && destinationPiece && destinationPiece.color === piece.color) {
                console.warn(`[Engine] Move rejected: Cannot capture own pieces (${piece.color} at ${from} vs ${destinationPiece.color} at ${to})`);
                this.dropSnapshot();
                return false;
            }

            const isCapture = (destinationPiece !== null && destinationPiece.color !== piece.color)
                || sharedAtDest.some(p => p.color !== piece.color && p.id !== piece.id);

            let pieceToMove = piece;
            if (promotionType) {
                // Built from the project's definitions. It keeps the pawn's id and square, so that
                // logic run during this move acts on the piece that is still standing there
                const newPiece = this.createPiece(piece.id, promotionType, piece.color, from);
                if (newPiece) pieceToMove = newPiece;
            }

            let movePrevented = false;
            let capturePrevented = false;
            let preventAction = 'Jump Back';

            // Execute logic hooks BEFORE actually moving
            const moveContext = {
                from, to,
                capturedPiece: isCapture ? destinationPiece : null,
                prevented: false,
                movePrevented: false,
                capturePrevented: false,
                preventAction: 'Jump Back'
            };

            // Logic may transform the mover, which puts a new object on `from`. Carry that one along.
            const adoptTransformed = () => {
                const current = this.getPiece(from);
                if (current && current !== piece) pieceToMove = current;
            };

            if (pieceToMove && (pieceToMove as any).isCustom) {
                // Fire every-square triggers for each intermediate square the piece slides through
                const fromC = toCoords(from);
                const toC = toCoords(to);
                const dxSlide = toC[0] - fromC[0];
                const dySlide = toC[1] - fromC[1];
                if (dxSlide !== 0 || dySlide !== 0) {
                    const gcdFn = (a: number, b: number): number => b === 0 ? a : gcdFn(b, a % b);
                    const steps = gcdFn(Math.abs(dxSlide), Math.abs(dySlide));
                    if (steps > 1) {
                        const stepX = dxSlide / steps;
                        const stepY = dySlide / steps;
                        for (let s = 1; s < steps; s++) {
                            const iSq = toSquare([fromC[0] + s * stepX, fromC[1] + s * stepY], this.gridType === 'square');
                            const sqContext = { ...moveContext, to: iSq, intermediateSquare: true };
                            (pieceToMove as any).executeLogicForSquare('on-move', sqContext, this);
                        }
                    }
                }

                (pieceToMove as any).executeLogic('on-move', moveContext, this);
                executor.processPhase('on-move', this);

                adoptTransformed();

                if (moveContext.prevented || moveContext.movePrevented) {
                    movePrevented = true;
                    preventAction = moveContext.preventAction || 'Jump Back';
                }
            }

            // on-capture trigger (only if move not prevented and it's a capture)
            let commonContext: any = null;
            if (!movePrevented && isCapture && this.getPiece(from)) {
                commonContext = {
                    attacker: pieceToMove,
                    capturedPiece: destinationPiece,
                    from, to,
                    prevented: false,
                    movePrevented: false,
                    capturePrevented: false,
                    preventAction: 'Jump Back'
                };

                // Fire on-captured on the attacker (when this piece captures another)
                if ((pieceToMove as any).isCustom) {
                    (pieceToMove as any).executeLogic('on-captured', commonContext, this);
                    if (commonContext.prevented || commonContext.movePrevented || commonContext.capturePrevented) {
                        movePrevented = true;
                        preventAction = commonContext.preventAction || 'Jump Back';
                    }
                }

                // Fire on-is-captured on the victim (legacy: also fire on attacker for on-capture alias)
                if ((pieceToMove as any).isCustom) {
                    (pieceToMove as any).executeLogic('on-is-captured', commonContext, this);
                    if (commonContext.prevented || commonContext.movePrevented || commonContext.capturePrevented) {
                        movePrevented = true;
                        preventAction = commonContext.preventAction || preventAction;
                    }
                }

                if (destinationPiece && (destinationPiece as any).isCustom) {
                    (destinationPiece as any).executeLogic('on-is-captured', commonContext, this);

                    if (commonContext.prevented || commonContext.movePrevented || commonContext.capturePrevented) {
                        capturePrevented = true;
                        preventAction = commonContext.preventAction || preventAction;
                    }
                }

                // Also fire on-is-captured for shared pieces at destination
                for (const sharedPiece of sharedAtDest) {
                    if ((sharedPiece as any).isCustom && sharedPiece.color !== piece.color) {
                        (sharedPiece as any).executeLogic('on-is-captured', commonContext, this);
                        if (commonContext.prevented || commonContext.movePrevented || commonContext.capturePrevented) {
                            capturePrevented = true;
                            preventAction = commonContext.preventAction || preventAction;
                        }
                    }
                }
            }

            // Effects queued by the capture triggers (an attacker that is killed, a piece that explodes...)
            executor.processPhase('on-move', this);
            adoptTransformed();

            // Logic killed the moving piece (or changed it while blocking the move): the move is spent.
            const killed = !this.getPiece(from);
            // A blocked promotion still has the pawn itself on `from`, which is no change.
            const changed = this.getPiece(from) !== pieceToMove && this.getPiece(from) !== piece;
            if (killed || ((movePrevented || capturePrevented) && changed)) {
                if (killed) this._leaveSquare(from, pieceToMove);
                this.stateManager.addMoveToHistory(from, to, pieceToMove.id);
                executor.processPhase('blast', this);
                return true;
            }

            // NOW decide what to do based on prevention flags
            if (movePrevented || capturePrevented) {

                // Handle Nearest Square: move attacker to nearest free neighbour instead
                if (preventAction === 'Nearest Square' && isCapture) {
                    const nearest = this.findNearestEmptySquare(to);
                    if (nearest) {
                        this.stateManager.setPiece(nearest, pieceToMove);
                        this._leaveSquare(from, pieceToMove);
                        pieceToMove.position = nearest;
                        pieceToMove.hasMoved = true;
                        this.stateManager.addMoveToHistory(from, nearest, pieceToMove.id);
                        executor.processPhase('blast', this);
                        return true;
                    }
                    // Fall through to Jump Back if no free square found
                }

                // Handle Share Square: attacker coexists with defender
                if (preventAction === 'Share Square' && isCapture) {
                    // Defender (current primary at 'to') becomes shared, attacker becomes primary
                    const defender = this.getPiece(to);
                    if (defender) {
                        this.stateManager.addSharedPiece(to, defender);
                    }
                    // Also demote existing shared pieces that were already there
                    // (they stay as shared alongside the new arrival)
                    this.stateManager.setPiece(to, pieceToMove);
                    this._leaveSquare(from, pieceToMove);
                    pieceToMove.position = to;
                    pieceToMove.hasMoved = true;
                    this.stateManager.addMoveToHistory(from, to, pieceToMove.id);
                    this.triggerEffect('share-square', to);
                    executor.processPhase('blast', this);
                    return true;
                }

                // Default: Jump Back (move denied, attacker returns to origin)
                console.warn(`[Engine] Move rejected by logic: ${from} -> ${to} (preventAction: ${preventAction})`);
                this.dropSnapshot();
                return false;
            }

            // No prevention - execute the move normally
            // Remove all enemy pieces at 'to' (primary + any shared)
            if (isCapture) {
                for (const sp of sharedAtDest) {
                    if (sp.color !== piece.color) {
                        this.stateManager.removeSharedPiece(to, sp.id);
                    }
                }
                this.stateManager.setPiece(to, null);
            }
            // Found before the king leaves: it needs the squares between king and rook as they are
            const castlingRook = this.findCastlingRook(pieceToMove, from, to);
            const enPassantVictim = this.getEnPassantVictim(from, to);
            this.stateManager.setPiece(to, pieceToMove);
            this._leaveSquare(from, pieceToMove);
            pieceToMove.position = to;
            pieceToMove.hasMoved = true;
            if (enPassantVictim) this.clearSquare(enPassantVictim);
            this.stateManager.addMoveToHistory(from, to, pieceToMove.id);
            if (castlingRook) this._moveCastlingRook(castlingRook, from, to);

            // Effects that act on the piece once it has landed (a slide moves it on from `to`)
            executor.processPhase('post-move', this);
            executor.processPhase('blast', this);
            // New pieces appear now, so the square the piece came from is free again
            executor.processPhase('after-move', this);
            // A piece that slid on, or fell off the board, is not on `to` any more
            const landedOn = pieceToMove.position;
            const stillOnBoard = this.getPiece(landedOn) === pieceToMove;

            // Execute Square Logic: on-step
            const squareCtx = {
                piece: pieceToMove,
                from, to: landedOn,
                movePrevented: false,
                gameWon: false,
                winner: null as string | null
            };
            if (stillOnBoard) SquareLogicRunner.execute(landedOn, 'on-step', squareCtx, this);
            
            // Execute proximity logic for all squares that have it
            for (const s in this.squareLogic) {
                SquareLogicRunner.execute(s as Square, 'on-proximity', squareCtx, this);
            }

            if (squareCtx.gameWon) {
                this.triggerEffect('win', squareCtx.winner === 'white' ? 'white_win' as any : 'black_win' as any);
            }
            
            // Turn Lifecycle: Update all custom pieces for the player whose turn it is now
            const currentTurn = this.stateManager.turn;
            const allSquares = this.getSquares();
            for (const s in allSquares) {
                const p = allSquares[s as Square];
                if (p && (p as any).isCustom && p.color === currentTurn) {
                    (p as any).updateTurnState(this);
                }
            }

            // Threat Detection
            this.checkThreats();

            // Whatever the turn triggers (on-turn-start, on-var...) queued runs now
            executor.processPhase('on-move', this);
            executor.processPhase('post-move', this);
            executor.processPhase('blast', this);
            executor.processPhase('after-move', this);
            executor.processPhase('end-of-turn', this);
            executor.clear();
            
            return true;
        }
        return false;
    }

    // findCastlingRook found the rook; it ends on the square the king crossed.
    private _moveCastlingRook(rookFrom: Square, kingFrom: Square, kingTo: Square): void {
        const rook = this.getPiece(rookFrom);
        if (!rook) return;

        const [fromX, fromY] = toCoords(kingFrom);
        const [toX] = toCoords(kingTo);
        const rookTo = toSquare([(fromX + toX) / 2, fromY], true);

        this.stateManager.setPiece(rookFrom, null);
        this.stateManager.setPiece(rookTo, rook);
        rook.position = rookTo;
        rook.hasMoved = true;
    }

    isSquareAttacked(square: Square, byColor: string): boolean {
        const squares = this.getSquares();
        for (const pos in squares) {
            const piece = squares[pos as Square];
            if (piece && piece.color === byColor) {
                if (piece.canAttack(square, this)) {
                    return true;
                }
            }
        }
        return false;
    }

    private checkThreats(): void {
        const squares = this.getSquares();
        for (const s in squares) {
            const piece = squares[s as Square];
            // Only logic with an "on threat" trigger reacts to being threatened
            if (piece && (piece as any).isCustom && (piece as CustomPiece).logic.some(b => b?.type === 'trigger' && b.id === 'on-threat')) {
                const opponentColor = piece.color === 'white' ? 'black' : 'white';
                // Find potential attackers
                for (const attackerPos in squares) {
                    const attacker = squares[attackerPos as Square];
                    if (attacker && attacker.color === opponentColor) {
                        if (attacker.canAttack(s as Square, this)) {
                            (piece as any).executeLogic('on-threat', { attacker, square: s }, this);
                        }
                    }
                }
            }
        }
    }

    /**
     * Handle a piece leaving a square. If there are shared pieces waiting there,
     * promote the first one to primary. Otherwise just clear the square.
     */
    private _leaveSquare(square: Square, leavingPiece: Piece) {
        const shared = this.getSharedPieces(square);
        const remaining = shared.filter(p => p.id !== leavingPiece.id);
        if (remaining.length > 0) {
            const newPrimary = remaining[0];
            this.stateManager.removeSharedPiece(square, newPrimary.id);
            this.stateManager.setPiece(square, newPrimary);
            // remaining[1..] stay as shared
        } else {
            this.stateManager.setPiece(square, null);
        }
    }

    setPiece(square: Square, piece: Piece | null): void {
        this.stateManager.setPiece(square, piece);
    }

    /** Remove everything on a square, including pieces sharing it. */
    clearSquare(square: Square): void {
        this.stateManager.setPiece(square, null);
        this.stateManager.clearSharedPieces(square);
    }

    getSquares(): Record<Square, Piece | null> {
        return this.stateManager.getSquares() as Record<Square, Piece | null>;
    }

    getHistory() {
        return this.stateManager.getHistory();
    }

    getTurn(): "white" | "black" {
        return this.stateManager.turn;
    }

    clone(): BoardClass {
        const clonedBoard = new BoardClass(undefined, undefined, this.width, this.height, this.gridType);
        clonedBoard.stateManager = this.stateManager.clone();
        clonedBoard.pieceDefinitions = this.pieceDefinitions;
        // Square logic changes as it runs (variables), so a copy that is played on needs its own
        clonedBoard.squareLogic = Object.keys(this.squareLogic).length > 0 ? JSON.parse(JSON.stringify(this.squareLogic)) : {};
        for (const square in this.squareStates) {
            const state = this.squareStates[square];
            clonedBoard.squareStates[square] = { tags: new Set(state.tags), disabled: state.disabled, customProps: { ...state.customProps } };
        }
        clonedBoard.topology = this.topology;
        clonedBoard.winner = this.winner;
        clonedBoard.lostKing = this.lostKing;
        clonedBoard.kingColors = new Set(this.kingColors);
        clonedBoard.positionHistory = [...this.positionHistory];
        clonedBoard.halfmoveClock = this.halfmoveClock;
        return clonedBoard;
    }

    private snapshots: Array<{
        squares: Record<Square, Piece | null>;
        turn: 'white' | 'black';
        pieceVariables: Record<string, Record<string, number>>;
        sharedPieces: Record<Square, Piece[]>;
        positionCount: number;
        halfmoveClock: number;
    }> = [];

    private dropSnapshot() {
        if (!this.simulating) this.snapshots.pop();
    }

    private saveSnapshot() {
        if (this.simulating) return;
        const currentSquares = this.getSquares();
        const squaresCopy: Record<Square, Piece | null> = {} as any;
        const pieceVariables: Record<string, Record<string, any>> = {};
        const sharedCopy: Record<Square, Piece[]> = {};

        for (const s in currentSquares) {
            const piece = currentSquares[s as Square];
            if (piece) {
                const clonedPiece = (piece as any).clone ? (piece as any).clone() : piece;
                squaresCopy[s as Square] = clonedPiece;
                if (piece instanceof CustomPiece) {
                    pieceVariables[piece.id] = JSON.parse(JSON.stringify(piece.variables || {}));
                }
            } else {
                squaresCopy[s as Square] = null;
            }
        }

        const allShared = this.getAllSharedPieces();
        for (const s in allShared) {
            sharedCopy[s as Square] = allShared[s as Square].map(p =>
                (p as any).clone ? (p as any).clone() : p
            ) as Piece[];
        }

        this.snapshots.push({
            squares: squaresCopy,
            turn: this.getTurn(),
            pieceVariables,
            sharedPieces: sharedCopy,
            positionCount: this.positionHistory.length,
            halfmoveClock: this.halfmoveClock
        });
    }

    undo() {
        if (this.snapshots.length > 0) {
            const snapshot = this.snapshots.pop();
            if (!snapshot) return;

            // Restore board state
            for (const s in snapshot.squares) {
                const p = snapshot.squares[s as Square];
                this.setPiece(s as Square, p);
                if (p) p.position = s as Square;
            }

            // Restore shared pieces: clear current, then restore from snapshot
            const allSquares = this.getSquares();
            for (const s in allSquares) {
                this.stateManager.clearSharedPieces(s as Square);
            }
            if (snapshot.sharedPieces) {
                for (const s in snapshot.sharedPieces) {
                    for (const p of snapshot.sharedPieces[s as Square]) {
                        this.stateManager.addSharedPiece(s as Square, p);
                    }
                }
            }

            // Restore variables
            const currentSquares = this.getSquares();
            for (const s in currentSquares) {
                const p = currentSquares[s as Square];
                if (p instanceof CustomPiece && snapshot.pieceVariables[p.id]) {
                    p.variables = { ...snapshot.pieceVariables[p.id] };
                }
            }

            this.positionHistory.length = Math.min(this.positionHistory.length, snapshot.positionCount);
            this.halfmoveClock = snapshot.halfmoveClock;
            // The undone move may be the one that lost a king
            if (this.lostKing) {
                if (this.lostKing !== 'both' && this.winner === (this.lostKing === 'white' ? 'black' : 'white')) this.winner = undefined;
                this.lostKing = undefined;
            }
            this.stateManager.revertLastMove();
            if (this.stateManager.turn !== snapshot.turn) {
                this.stateManager.turn = snapshot.turn;
            }
        }
    }
}
