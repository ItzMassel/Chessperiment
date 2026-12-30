import { Square, SquareState } from './types';
import { Piece, Pawn, Rook, Knight, Bishop, Queen, King, CustomPiece } from './piece';
import { BoardStateManager } from './state';
import { toCoords, toSquare } from './utils';
import { GridType } from '../lib/grid/GridType';
import { SquareGrid } from '../lib/grid/SquareGrid';
import { HexGrid } from '../lib/grid/HexGrid';
import { SquareLogicRunner, SquareLogic } from './logic/SquareLogicRunner';
import { BoardTopology } from './topology';
import { EffectExecutor } from './effects';
import { LogicRunner } from './logic/LogicRunner';

// The standard game screens send a promotion as its chess letter
const PROMOTION_CODES: Record<string, string> = { q: 'Queen', r: 'Rook', b: 'Bishop', n: 'Knight' };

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

/** Stand-in "square" for pieces that are not on the board (bench pieces, drop origin). */
export const BENCH_SQUARE: Square = 'bench';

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
    /**
     * Whether the players of this board can drop pieces from the bench. Only then does the "bench"
     * piece logic put a piece there; on any other board it just removes the piece, so nothing ends
     * up waiting where nobody can reach it.
     */
    public benchEnabled = false;

    constructor(initialPieces?: Record<Square, Piece | null>, activeSquares?: Square[], width: number = 8, height: number = 8, gridType: 'square' | 'hex' = 'square', squareLogic?: Record<Square, SquareLogic>, benchPieces?: Piece[]) {
        this.width = width;
        this.height = height;
        this.gridType = gridType;
        this.grid = gridType === 'hex' ? new HexGrid() : new SquareGrid();
        const squares = this.ensureAllSquares(
            initialPieces || this.setupInitialBoard(),
            width, height, gridType, activeSquares
        );
        this.stateManager = new BoardStateManager(squares, activeSquares);
        if (squareLogic) this.squareLogic = squareLogic;
        if (benchPieces) {
            for (const piece of benchPieces) this.addToBench(piece);
        }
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
        // Entries outside the board (left over from a bigger board, or a negative square)
        // are dropped, so they can never turn up as a destination.
        for (const sq in provided) {
            if (!(sq in full)) continue;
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
                        if (this.isActive(sq) && this.getPiece(sq) === null) {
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
                    if (this.isActive(sq) && this.getPiece(sq) === null) {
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
            const nextSquare = toSquare([coords[0], toRow + dr]);
            return !this.isActive(nextSquare);
        }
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
        try {
            return this.performMove(from, to, promotion, force, executor);
        } finally {
            LogicRunner.setEffectExecutor(previous);
        }
    }

    private performMove(from: Square, to: Square, promotion: string | undefined, force: boolean, executor: EffectExecutor): boolean {
        const piece = this.getPiece(from);
        if (piece) {
            this.saveSnapshot(); // Save state before any potential logic execution or move

            let destinationPiece = this.getPiece(to);
            // Also consider shared pieces at the destination for capture detection
            const sharedAtDest = this.getSharedPieces(to);

            if (!force && destinationPiece && destinationPiece.color === piece.color) {
                console.warn(`[Engine] Move rejected: Cannot capture own pieces (${piece.color} at ${from} vs ${destinationPiece.color} at ${to})`);
                this.snapshots.pop();
                return false;
            }

            const isCapture = (destinationPiece !== null && destinationPiece.color !== piece.color)
                || sharedAtDest.some(p => p.color !== piece.color && p.id !== piece.id);

            let pieceToMove = piece;
            // The promotion comes from the player, so it only counts for a pawn reaching the far row
            if (promotion && this.isPromotionMove(from, to)) {
                // Built from the project's definitions. It keeps the pawn's id and square, so that
                // logic run during this move acts on the piece that is still standing there
                const newPiece = this.createPiece(piece.id, PROMOTION_CODES[promotion] || promotion, piece.color, from);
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
                this.snapshots.pop();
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
            const kingHadMoved = pieceToMove.hasMoved;
            this.stateManager.setPiece(to, pieceToMove);
            this._leaveSquare(from, pieceToMove);
            pieceToMove.position = to;
            pieceToMove.hasMoved = true;
            this.stateManager.addMoveToHistory(from, to, pieceToMove.id);
            this._moveCastlingRook(from, to, pieceToMove, kingHadMoved);

            this.runPostMoveHooks(pieceToMove, from, to, executor);
            return true;
        }
        return false;
    }

    /**
     * Everything that happens after a piece has landed on `to` and the turn has
     * passed: effects that act on the landed piece, square logic, the next player's
     * turn-state update, threat detection and whatever the new turn triggers. Shared
     * by regular moves and bench drops.
     */
    private runPostMoveHooks(piece: Piece, from: Square, to: Square, executor: EffectExecutor): void {
        // Effects that act on the piece once it has landed (a slide moves it on from `to`)
        executor.processPhase('post-move', this);
        executor.processPhase('blast', this);
        // New pieces appear now, so the square the piece came from is free again
        executor.processPhase('after-move', this);
        // A piece that slid on, or fell off the board, is not on `to` any more
        const landedOn = piece.position;
        const stillOnBoard = this.getPiece(landedOn) === piece;

        // Execute Square Logic: on-step
        const squareCtx = {
            piece,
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
    }

    // ── Bench ────────────────────────────────────────────────────────────────
    // The bench holds pieces that are in the game but not on the board yet. A
    // player brings one in by dropping it onto an empty square instead of moving.

    /** Pieces waiting on the bench (all of them, or only one color's). */
    getBench(color?: 'white' | 'black'): Piece[] {
        return this.stateManager.getBench(color) as Piece[];
    }

    /** Put a piece on the bench. Its position is cleared since it is off the board. */
    addToBench(piece: Piece): void {
        piece.position = BENCH_SQUARE;
        this.stateManager.addToBench(piece);
    }

    /** A piece on the board by id, also one that shares a square with another. */
    findPieceOnBoard(...ids: string[]): Piece | null {
        const squares = this.getSquares();
        for (const square in squares) {
            const found = squares[square as Square];
            if (found && ids.includes(found.id)) return found;
        }
        for (const square in squares) {
            const found = this.getSharedPieces(square as Square).find(p => ids.includes(p.id));
            if (found) return found;
        }
        return null;
    }

    /** A king can only wait on its own bench: a second king for the other side would escape check. */
    canJoinBench(piece: Piece, toColor: 'white' | 'black' = piece.color): boolean {
        return !(this.benchEnabled && toColor !== piece.color && piece.type.toLowerCase() === 'king');
    }

    /**
     * Take a piece off the board and put it on the bench of `toColor` (its own side by default), from
     * where that player can drop it again. On a bench of the other side the piece changes color.
     * Returns false if nothing happened: the piece is not on the board, or it is a king that would
     * join the other side (check only tracks one king per side).
     * Without a bench to put it on (see `benchEnabled`) the piece is simply removed.
     */
    sendToBench(piece: Piece, toColor: 'white' | 'black' = piece.color): boolean {
        const square = piece.position;
        const isPrimary = this.getPiece(square)?.id === piece.id;
        const isShared = !isPrimary && this.getSharedPieces(square).some(p => p.id === piece.id);
        if (!isPrimary && !isShared) return false;
        if (!this.canJoinBench(piece, toColor)) return false;

        if (isPrimary) this._leaveSquare(square, piece);
        else this.stateManager.removeSharedPiece(square, piece.id);

        if (!this.benchEnabled) {
            this.triggerEffect('kill', square);
            return true;
        }

        let benched = piece;
        if (toColor !== piece.color) {
            // The other side gets its own copy: the color is part of the piece
            benched = piece.clone() as Piece;
            benched.id = `${piece.id.replace(/_bench_\d+$/, '')}_bench_${this.getHistory().length}`;
            benched.color = toColor;
            if (benched instanceof CustomPiece) {
                // The picture depends on the side
                const definition = this.findPieceDefinition(benched.type) || this.findPieceDefinition(benched.name);
                if (definition) benched.image = toColor === 'white' ? definition.imageWhite : definition.imageBlack;
            }
        }
        this.addToBench(benched);
        return true;
    }

    /**
     * A pawn dropped on its promotion rank could never promote or move, so square
     * boards don't allow it. (Hex boards have no fixed promotion rank.)
     */
    isDeadPawnDrop(piece: Piece, to: Square): boolean {
        if (this.gridType !== 'square' || piece.type.toLowerCase() !== 'pawn') return false;
        const row = toCoords(to)[1];
        return piece.color === 'white' ? row === this.height - 1 : row === 0;
    }

    /**
     * Drop a bench piece onto an empty, active square. This uses up the turn like
     * a move. Only checks that the drop is physically possible; whether it is
     * *allowed* (turn order, king safety, ...) is up to ValidatorClass.
     */
    dropPiece(pieceId: string, to: Square): boolean {
        const executor = new EffectExecutor();
        const previous = LogicRunner.getEffectExecutor();
        LogicRunner.setEffectExecutor(executor);
        try {
            return this.performDrop(pieceId, to, executor);
        } finally {
            LogicRunner.setEffectExecutor(previous);
        }
    }

    private performDrop(pieceId: string, to: Square, executor: EffectExecutor): boolean {
        const piece = this.stateManager.getBench().find(p => p.id === pieceId) as Piece | undefined;
        if (!piece) return false;
        if (!this.isActive(to) || this.getPiece(to) !== null) return false;

        this.saveSnapshot();
        this.stateManager.removeFromBench(pieceId);
        this.stateManager.setPiece(to, piece);
        piece.position = to;
        piece.hasMoved = true;
        this.stateManager.addMoveToHistory(BENCH_SQUARE, to, piece.id);

        this.runPostMoveHooks(piece, BENCH_SQUARE, to, executor);
        return true;
    }

    // RulesEngine._isCastling already validated the move; here we only relocate the rook.
    // Corner files 0 and 7 match the assumption made in RulesEngine._isCastling.
    private _moveCastlingRook(from: Square, to: Square, king: Piece, kingHadMoved: boolean): void {
        if (king.type !== 'king' || kingHadMoved || this.gridType !== 'square') return;

        const [fromX, fromY] = toCoords(from);
        const [toX, toY] = toCoords(to);
        if (Math.abs(toX - fromX) !== 2 || fromY !== toY) return;

        const rookFrom = toSquare([toX > fromX ? 7 : 0, fromY], true);
        const rookTo = toSquare([(fromX + toX) / 2, fromY], true);
        const rook = this.getPiece(rookFrom);
        if (!rook || rook.type !== 'rook' || rook.color !== king.color) return;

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
            if (piece && (piece as any).isCustom) {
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
        clonedBoard.benchEnabled = this.benchEnabled;
        return clonedBoard;
    }

    private snapshots: Array<{
        squares: Record<Square, Piece | null>;
        turn: 'white' | 'black';
        pieceVariables: Record<string, Record<string, number>>;
        sharedPieces: Record<Square, Piece[]>;
        bench: Piece[];
    }> = [];

    private saveSnapshot() {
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

        const benchCopy = this.getBench().map(p => (p as any).clone ? (p as any).clone() : p) as Piece[];

        this.snapshots.push({
            squares: squaresCopy,
            turn: this.getTurn(),
            pieceVariables,
            sharedPieces: sharedCopy,
            bench: benchCopy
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

            // Restore the bench (a drop takes a piece off it)
            if (snapshot.bench) this.stateManager.setBench(snapshot.bench);

            // Restore variables
            const currentSquares = this.getSquares();
            for (const s in currentSquares) {
                const p = currentSquares[s as Square];
                if (p instanceof CustomPiece && snapshot.pieceVariables[p.id]) {
                    p.variables = { ...snapshot.pieceVariables[p.id] };
                }
            }

            this.stateManager.revertLastMove();
            if (this.stateManager.turn !== snapshot.turn) {
                this.stateManager.turn = snapshot.turn;
            }
        }
    }
}
