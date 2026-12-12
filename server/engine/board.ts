import { Square } from './types';
import { Piece, Pawn, Rook, Knight, Bishop, Queen, King, CustomPiece } from './piece';
import { BoardStateManager } from './state';
import { toCoords, toSquare } from './utils';
import { GridType } from '../lib/grid/GridType';
import { SquareGrid } from '../lib/grid/SquareGrid';
import { HexGrid } from '../lib/grid/HexGrid';
import { SquareLogicRunner, SquareLogic } from './logic/SquareLogicRunner';

export class BoardClass {
    private stateManager: BoardStateManager;
    public readonly width: number;
    public readonly height: number;
    public gridType: 'square' | 'hex';
    private grid: GridType;
    private effectListeners: ((effect: { type: string, position: Square }) => void)[] = [];
    public squareLogic: Record<Square, SquareLogic> = {};
    // The project's custom pieces and the pieces logic has asked to add (clone block)
    public pieceDefinitions: any[] = [];
    public pendingClones: Array<{ source: any, pieceType: string, sameSide: boolean, square: Square, offset?: { dx: number, dy: number } }> = [];

    constructor(initialPieces?: Record<Square, Piece | null>, activeSquares?: Square[], width: number = 8, height: number = 8, gridType: 'square' | 'hex' = 'square', squareLogic?: Record<Square, SquareLogic>) {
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
    }

    addEffectListener(fn: (effect: { type: string, position: Square }) => void) {
        this.effectListeners.push(fn);
    }

    removeEffectListener(fn: (effect: { type: string, position: Square }) => void) {
        this.effectListeners = this.effectListeners.filter(l => l !== fn);
    }

    triggerEffect(type: string, position: Square) {
        this.effectListeners.forEach(fn => fn({ type, position }));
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
     * Guarantee the square map has an entry for every cell of the board.
     *
     * Callers build `initialPieces` with only the occupied squares, but the
     * engine (legal-move generation, attack scans, king lookup) assumes
     * `getSquares()` enumerates the whole board. A square missing from the map
     * is invisible as a move destination, which made move generation return
     * nothing and the game report an instant checkmate/stalemate. Backfill the
     * gaps with `null`.
     */
    private ensureAllSquares(
        provided: Record<Square, Piece | null>,
        width: number,
        height: number,
        gridType: 'square' | 'hex',
        activeSquares?: Square[],
    ): Record<Square, Piece | null> {
        const full: Record<Square, Piece | null> = {};

        for (let y = 0; y < height; y++) {
            for (let x = 0; x < width; x++) {
                full[toSquare([x, y], gridType === 'square')] = null;
            }
        }

        if (activeSquares) {
            for (const sq of activeSquares) {
                if (!(sq in full)) full[sq] = null;
            }
        }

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

    // The custom piece called `type` (by name or id), else by name in any letter case
    findPieceDefinition(type: string): any {
        const lower = type.toLowerCase();
        return this.pieceDefinitions.find(d => d.name === type || d.id === type)
            || this.pieceDefinitions.find(d => d.name?.toLowerCase() === lower);
    }

    // A new piece of a standard type or of one of the project's custom pieces
    createPiece(id: string, type: string, color: 'white' | 'black', square: Square): Piece | null {
        const definition = this.findPieceDefinition(type);
        if (!definition) return Piece.createStandard(id, type, color, square);
        const name = definition.name || type;
        return Piece.create(id, name, color, square, definition.rules || definition.moves || [], definition.logic || [], name);
    }

    // Adds the pieces the clone block asked for, where the square is still free
    private runPendingClones() {
        const clones = this.pendingClones;
        this.pendingClones = [];
        for (const { source, pieceType, sameSide, square: cameFrom, offset } of clones) {
            let square: Square = cameFrom;
            if (offset) {
                if (this.gridType !== 'square') continue;
                // A transformation replaces the piece object, so look for where the piece is now.
                // A captured piece is gone, and counts from where it stood.
                const current = Object.values(this.getSquares()).find(p => p && p.id === source.id);
                const origin: Square = (current || source).position;
                const [x, y] = toCoords(origin);
                const toX = x + offset.dx;
                const toY = y + offset.dy;
                if (toX < 0 || toY < 0 || toX >= this.width || toY >= this.height) continue;
                square = toSquare([toX, toY], !origin.includes(','));
            }

            if (!square || !this.isActive(square)) continue;
            if (this.getPiece(square) || this.getSharedPieces(square).length > 0) continue;

            const color = sameSide ? source.color : (source.color === 'white' ? 'black' : 'white');
            const id = `${source.id}_clone_${this.getHistory().length}_${square}`;
            let piece: any;
            if (pieceType === 'This piece') {
                // A copy keeps the variables, but not the cooldown
                piece = source.clone();
                piece.id = id;
                piece.color = color;
                if (piece.variables) delete piece.variables.cooldown;
            } else {
                piece = this.createPiece(id, pieceType, color, square);
            }
            if (!piece) continue;

            piece.position = square;
            piece.hasMoved = true;
            this.stateManager.setPiece(square, piece);
        }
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

    /**
     * Handle a piece leaving a square. Promotes a shared piece to primary if present.
     */
    private _leaveSquare(square: Square, leavingPiece: Piece) {
        const shared = this.getSharedPieces(square);
        const remaining = shared.filter(p => p.id !== leavingPiece.id);
        if (remaining.length > 0) {
            const newPrimary = remaining[0];
            this.stateManager.removeSharedPiece(square, newPrimary.id);
            this.stateManager.setPiece(square, newPrimary);
        } else {
            this.stateManager.setPiece(square, null);
        }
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

    movePiece(from: Square, to: Square, promotion?: string): boolean {
        const piece = this.getPiece(from);
        if (piece) {
            this.saveSnapshot();
            this.pendingClones = [];

            let destinationPiece = this.getPiece(to);
            const sharedAtDest = this.getSharedPieces(to);

            if (destinationPiece && destinationPiece.color === piece.color) {
                console.warn(`[Engine] Move rejected: Cannot capture own pieces (${piece.color} at ${from} vs ${destinationPiece.color} at ${to})`);
                this.snapshots.pop();
                return false;
            }

            const isCapture = (destinationPiece !== null && destinationPiece.color !== piece.color)
                || sharedAtDest.some(p => p.color !== piece.color && p.id !== piece.id);

            let pieceToMove = piece;
            if (promotion) {
                const newPiece = Piece.create(`${piece.id}_promo`, promotion as any, piece.color, to);
                if (newPiece) pieceToMove = newPiece;
            }

            let movePrevented = false;
            let capturePrevented = false;
            let preventAction = 'Jump Back';

            const moveContext = {
                from, to,
                capturedPiece: isCapture ? destinationPiece : null,
                prevented: false,
                movePrevented: false,
                capturePrevented: false,
                preventAction: 'Jump Back',
                gameWon: false,
                winner: null as string | null
            };

            if (pieceToMove && (pieceToMove as any).isCustom) {
                (pieceToMove as any).executeLogic('on-move', moveContext, this);
                pieceToMove = this.getPiece(from) || pieceToMove;

                if (moveContext.prevented || moveContext.movePrevented) {
                    movePrevented = true;
                    preventAction = moveContext.preventAction || 'Jump Back';
                }
                if (moveContext.gameWon) {
                    this.triggerEffect('win', moveContext.winner === 'white' ? 'white_win' as any : 'black_win' as any);
                }
            }

            let commonContext: any = null;
            if (!movePrevented && isCapture) {
                commonContext = {
                    attacker: pieceToMove,
                    capturedPiece: destinationPiece,
                    from, to,
                    prevented: false,
                    movePrevented: false,
                    capturePrevented: false,
                    preventAction: 'Jump Back',
                    gameWon: false,
                    winner: null as string | null
                };

                if ((pieceToMove as any).isCustom) {
                    (pieceToMove as any).executeLogic('on-is-captured', commonContext, this);
                    if (commonContext.prevented || commonContext.movePrevented || commonContext.capturePrevented) {
                        movePrevented = true;
                        preventAction = commonContext.preventAction || 'Jump Back';
                    }
                }

                if (destinationPiece && (destinationPiece as any).isCustom) {
                    (destinationPiece as any).executeLogic('on-is-captured', commonContext, this);
                    if (commonContext.prevented || commonContext.movePrevented || commonContext.capturePrevented) {
                        capturePrevented = true;
                        preventAction = commonContext.preventAction || preventAction;
                    }
                }

                for (const sharedPiece of sharedAtDest) {
                    if ((sharedPiece as any).isCustom && sharedPiece.color !== piece.color) {
                        (sharedPiece as any).executeLogic('on-is-captured', commonContext, this);
                        if (commonContext.prevented || commonContext.movePrevented || commonContext.capturePrevented) {
                            capturePrevented = true;
                            preventAction = commonContext.preventAction || preventAction;
                        }
                    }
                }

                if (commonContext.gameWon) {
                    this.triggerEffect('win', commonContext.winner === 'white' ? 'white_win' as any : 'black_win' as any);
                }
            }

            // NOW decide what to do based on prevention flags
            if (movePrevented || capturePrevented) {
                if (this.getPiece(from) !== pieceToMove) {
                    this.stateManager.addMoveToHistory(from, to, pieceToMove.id);
                    return true;
                }

                if (preventAction === 'Nearest Square' && isCapture) {
                    const nearest = this.findNearestEmptySquare(to);
                    if (nearest) {
                        this.stateManager.setPiece(nearest, pieceToMove);
                        this._leaveSquare(from, pieceToMove);
                        pieceToMove.position = nearest;
                        pieceToMove.hasMoved = true;
                        this.stateManager.addMoveToHistory(from, nearest, pieceToMove.id);
                        return true;
                    }
                }

                if (preventAction === 'Share Square' && isCapture) {
                    const defender = this.getPiece(to);
                    if (defender) {
                        this.stateManager.addSharedPiece(to, defender);
                    }
                    this.stateManager.setPiece(to, pieceToMove);
                    this._leaveSquare(from, pieceToMove);
                    pieceToMove.position = to;
                    pieceToMove.hasMoved = true;
                    this.stateManager.addMoveToHistory(from, to, pieceToMove.id);
                    this.triggerEffect('share-square', to);
                    return true;
                }

                console.warn(`[Engine] Move rejected by logic: ${from} -> ${to} (preventAction: ${preventAction})`);
                this.snapshots.pop();
                return false;
            }

            // No prevention - execute the move normally
            if (isCapture) {
                for (const sp of sharedAtDest) {
                    if (sp.color !== piece.color) {
                        this.stateManager.removeSharedPiece(to, sp.id);
                    }
                }
                this.stateManager.setPiece(to, null);
            }
            this.stateManager.setPiece(to, pieceToMove);
            this._leaveSquare(from, pieceToMove);
            pieceToMove.position = to;
            pieceToMove.hasMoved = true;
            this.stateManager.addMoveToHistory(from, to, pieceToMove.id);
            // New pieces appear now, so the square the piece came from is free again
            this.runPendingClones();

            // Execute Square Logic: on-step
            const squareCtx = {
                piece: pieceToMove,
                from, to,
                movePrevented: false,
                gameWon: false,
                winner: null as string | null
            };
            SquareLogicRunner.execute(to, 'on-step', squareCtx, this);
            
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
            // Clones asked for by turn and threat triggers
            this.runPendingClones();
            
            return true;
        }
        return false;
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

    setPiece(square: Square, piece: Piece | null): void {
        this.stateManager.setPiece(square, piece);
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
        return clonedBoard;
    }

    private snapshots: Array<{
        squares: Record<Square, Piece | null>;
        turn: 'white' | 'black';
        pieceVariables: Record<string, Record<string, number>>;
        sharedPieces: Record<Square, Piece[]>;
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

        this.snapshots.push({
            squares: squaresCopy,
            turn: this.getTurn(),
            pieceVariables,
            sharedPieces: sharedCopy
        });
    }

    undo() {
        if (this.snapshots.length > 0) {
            const snapshot = this.snapshots.pop();
            if (!snapshot) return;

            for (const s in snapshot.squares) {
                const p = snapshot.squares[s as Square];
                this.setPiece(s as Square, p);
                if (p) p.position = s as Square;
            }

            // Restore shared pieces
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
