import { Square } from './types';
import type { BoardClass } from './board';
import { Piece, CustomPiece } from './piece';
import { toCoords, toSquare } from './utils';

/**
 * Effect phase - determines when effects execute during a turn.
 * 'after-move' runs once everything that can still shift the moved piece is done.
 * 'blast' is for explosions set off by a move: after the pieces landed, before new ones appear.
 */
export type EffectPhase = 'pre-move' | 'on-move' | 'post-move' | 'blast' | 'after-move' | 'end-of-turn';

/**
 * Effect - represents a state mutation to be executed.
 * ALL game state changes must flow through the effect system.
 */
export interface Effect {
    type: 'transform' | 'remove' | 'spawn' | 'clone' | 'bench' | 'move' | 'slide' | 'setSquareState' | 'addSquareTag' | 'removeSquareTag' | 'cancelMove' | 'win' | 'explode';
    phase: EffectPhase;
    target: Square | string; // Square or piece ID
    params: Record<string, any>;
}

/**
 * Single source of truth for all state mutations.
 * Enforces the invariant: triggers/logic enqueue effects, never mutate directly.
 */
export class EffectExecutor {
    private queue: Effect[] = [];
    private moveWasCancelled: boolean = false;

    /**
     * Enqueue an effect to be processed.
     */
    enqueue(effect: Effect): void {
        this.queue.push(effect);
    }

    /**
     * Check if a move was cancelled by a previous effect.
     */
    wasMoveCancelled(): boolean {
        return this.moveWasCancelled;
    }

    /**
     * Process all effects for a specific phase.
     */
    processPhase(phase: EffectPhase, board: BoardClass): void {
        // Filter effects for this phase
        const phaseEffects = this.queue.filter(e => e.phase === phase);
        
        // Execute each effect
        for (const effect of phaseEffects) {
            this.executeEffect(effect, board);
        }
        
        // Remove processed effects
        this.queue = this.queue.filter(e => e.phase !== phase);
    }

    /**
     * Execute a single effect.
     */
    private executeEffect(effect: Effect, board: BoardClass): void {
        switch (effect.type) {
            case 'transform':
                this.executeTransform(effect, board);
                break;
            
            case 'remove':
                this.executeRemove(effect, board);
                break;
            
            case 'spawn':
                this.executeSpawn(effect, board);
                break;
            
            case 'clone':
                this.executeClone(effect, board);
                break;

            case 'bench':
                this.executeBench(effect, board);
                break;
            
            case 'move':
                this.executeMove(effect, board);
                break;
            
            case 'slide':
                this.executeSlide(effect, board);
                break;

            case 'setSquareState':
                this.executeSetSquareState(effect, board);
                break;
            
            case 'addSquareTag':
                this.executeAddSquareTag(effect, board);
                break;
            
            case 'removeSquareTag':
                this.executeRemoveSquareTag(effect, board);
                break;
            
            case 'cancelMove':
                this.executeCancelMove(effect);
                break;
            
            case 'win':
                this.executeWin(effect, board);
                break;
            
            case 'explode':
                this.executeExplode(effect, board);
                break;
        }
    }

    private executeTransform(effect: Effect, board: BoardClass): void {
        const { target, params } = effect;
        const { newType, newColor } = params;
        
        // Target can be a square ("a1" or "0,0") or a piece ID. Every square of the board has an
        // entry in getSquares(), even an empty one, so that tells the two apart.
        const squares = board.getSquares();
        let square: Square;
        if (typeof target === 'string' && target in squares) {
            square = target as Square;
        } else {
            const found = Object.entries(squares).find(([_, p]) => p?.id === target);
            if (!found) return;
            square = found[0] as Square;
        }
        
        const piece = board.getPiece(square);
        if (!piece) return;
        
        // Built from the project's definitions, so a custom piece keeps its moves, logic and picture
        const newPiece = board.createPiece(
            `${piece.id}_transformed`,
            newType || piece.type,
            newColor || piece.color,
            square
        );
        
        if (newPiece) {
            board.setPiece(square, newPiece);
        }
    }

    private executeRemove(effect: Effect, board: BoardClass): void {
        const square = effect.target as Square;
        if (!board.getPiece(square)) return;
        board.setPiece(square, null);
        board.triggerEffect('kill', square);
    }

    private executeSpawn(effect: Effect, board: BoardClass): void {
        const square = effect.target as Square;
        const { pieceType, color, pieceId } = effect.params;
        
        // Don't spawn if square occupied
        if (board.getPiece(square)) return;
        
        const piece = Piece.create(
            pieceId || `spawned_${square}_${Date.now()}`,
            pieceType,
            color,
            square
        );
        
        if (piece) {
            board.setPiece(square, piece);
        }
    }

    /**
     * Puts a new piece next to `source`, the piece whose logic asked for it: on `square`, or
     * `offset` away from where `source` stands now. Nothing happens if that square is not free.
     * A copy of the source keeps its variables but not its cooldown; another piece type starts
     * fresh. Either way the new piece counts as already moved.
     */
    private executeClone(effect: Effect, board: BoardClass): void {
        const { source, pieceType, sameSide, offset } = effect.params;
        let square = effect.target as Square;

        if (offset) {
            if (board.gridType !== 'square') return;
            // A transformation replaces the piece object, so look for where the piece is now.
            // A captured piece is gone, and counts from where it stood.
            const current = Object.values(board.getSquares())
                .find(p => p && (p.id === source.id || p.id === `${source.id}_transformed`));
            const origin: Square = (current || source).position;
            const [x, y] = toCoords(origin);
            const toX = x + offset.dx;
            const toY = y + offset.dy;
            if (toX < 0 || toY < 0 || toX >= board.width || toY >= board.height) return;
            square = toSquare([toX, toY], !origin.includes(','));
        }

        if (!square || !board.isActive(square)) return;
        if (board.getPiece(square) || board.getSharedPieces(square).length > 0) return;
        if (board.getSquareState(square).disabled) return;

        const color = sameSide ? source.color : (source.color === 'white' ? 'black' : 'white');
        // Built from the move number and square, so replaying a move gives the same id
        const id = `${source.id}_clone_${board.getHistory().length}_${square}`;

        let piece: Piece | null;
        if (pieceType === 'This piece') {
            piece = source.clone() as Piece;
            piece.id = id;
            piece.color = color;
            if (piece instanceof CustomPiece) {
                const variables = { ...piece.variables };
                delete variables.cooldown;
                piece.variables = variables;
                // The picture depends on the side
                const definition = board.findPieceDefinition(piece.type) || board.findPieceDefinition(piece.name);
                if (definition && color !== source.color) {
                    piece.image = color === 'white' ? definition.imageWhite : definition.imageBlack;
                }
            }
        } else {
            piece = board.createPiece(id, pieceType, color, square);
        }
        if (!piece) return;

        piece.position = square;
        piece.hasMoved = true;
        board.setPiece(square, piece);
    }

    /**
     * Takes `source`, the piece whose logic asked for it, off the board and puts it on the bench of
     * its own side, or of the other one. Does nothing if the piece is not on the board any more.
     */
    private executeBench(effect: Effect, board: BoardClass): void {
        const { source, sameSide } = effect.params;
        // A transformation replaces the piece object, so look for the piece as it is now
        const current = board.findPieceOnBoard(source.id, `${source.id}_transformed`);
        if (!current) return;
        const color = sameSide ? current.color : (current.color === 'white' ? 'black' : 'white');
        board.sendToBench(current, color);
    }

    private executeMove(effect: Effect, board: BoardClass): void {
        const { from, to } = effect.params;
        const piece = board.getPiece(from as Square);
        
        if (!piece) return;
        
        board.setPiece(to as Square, piece);
        board.setPiece(from as Square, null);
        piece.position = to as Square;
        piece.hasMoved = true;
    }

    /**
     * Pushes the piece standing on `target` up to `distance` squares along (dx, dy), one square
     * at a time. It stops in front of another piece or a disabled square and never captures.
     * At the edge of the board it either stops too or, with edge "fall", slides off and is removed.
     */
    private executeSlide(effect: Effect, board: BoardClass): void {
        const start = effect.target as Square;
        const { dx, dy, distance, edge, pieceId } = effect.params;
        const piece = board.getPiece(start);

        // Only the piece that asked to slide moves (it may have been captured in the meantime)
        if (!piece || (pieceId && piece.id !== pieceId)) return;
        // Sliding follows straight lines of a square grid
        if (board.gridType !== 'square') return;
        const stepX = Number(dx) || 0;
        const stepY = Number(dy) || 0;
        if (stepX === 0 && stepY === 0) return;

        const useAlgebraic = !start.includes(',');
        let [x, y] = toCoords(start);
        let landed = start;
        let fell = false;

        const steps = Math.max(0, Math.floor(Number(distance) || 0));
        for (let i = 0; i < steps; i++) {
            const nextX = x + stepX;
            const nextY = y + stepY;
            const inside = nextX >= 0 && nextY >= 0 && nextX < board.width && nextY < board.height
                && board.isActive(toSquare([nextX, nextY], useAlgebraic));
            if (!inside) {
                fell = edge === 'fall';
                break;
            }

            const next = toSquare([nextX, nextY], useAlgebraic);
            if (board.getPiece(next) || board.getSharedPieces(next).length > 0) break;
            if (board.getSquareState(next).disabled) break;

            x = nextX;
            y = nextY;
            landed = next;
        }

        if (landed !== start) {
            board.setPiece(start, null);
            board.setPiece(landed, piece);
            piece.position = landed;
            board.retargetLastMove(landed);
        }

        if (fell) {
            board.setPiece(landed, null);
            board.triggerEffect('kill', landed);
        }
    }

    private executeSetSquareState(effect: Effect, board: BoardClass): void {
        const square = effect.target as Square;
        const { state } = effect.params;
        
        // Merge with existing state
        const currentState = board.getSquareState(square);
        board.setSquareState(square, {
            ...currentState,
            ...state
        });
    }

    private executeAddSquareTag(effect: Effect, board: BoardClass): void {
        const square = effect.target as Square;
        const { tag } = effect.params;
        
        const state = board.getSquareState(square);
        if (!state.tags) {
            state.tags = new Set();
        }
        state.tags.add(tag);
        board.setSquareState(square, state);
    }

    private executeRemoveSquareTag(effect: Effect, board: BoardClass): void {
        const square = effect.target as Square;
        const { tag } = effect.params;
        
        const state = board.getSquareState(square);
        if (state.tags) {
            state.tags.delete(tag);
            board.setSquareState(square, state);
        }
    }

    private executeCancelMove(effect: Effect): void {
        this.moveWasCancelled = true;
    }

    private executeWin(effect: Effect, board: BoardClass): void {
        const { winner } = effect.params;
        board.triggerEffect('win', winner === 'white' ? 'white_win' as any : 'black_win' as any);
    }

    private executeExplode(effect: Effect, board: BoardClass): void {
        const { radius, source } = effect.params;
        let square = effect.target as Square;
        if (source) {
            // A transformation replaces the piece object, so look for where the piece is now.
            // A captured piece is gone, and counts from where it stood.
            const current = Object.values(board.getSquares())
                .find(p => p && (p.id === source.id || p.id === `${source.id}_transformed`));
            square = (current || source).position;
        }
        const r = Number(radius) || 0;
        
        const [targetCol, targetRow] = toCoords(square);
        const useAlgebraic = !square.includes(',');
        const squares = board.getSquares();

        for (let col = targetCol - r; col <= targetCol + r; col++) {
            for (let row = targetRow - r; row <= targetRow + r; row++) {
                const sq = toSquare([col, row], useAlgebraic);
                // Without a custom board shape every name counts as active, so also check it exists.
                if (sq in squares && board.isActive(sq)) {
                    board.clearSquare(sq);
                    board.triggerEffect('kill', sq); // Reuse kill effect visual for each exploded square
                }
            }
        }
    }

    /**
     * Clear all queued effects.
     */
    clear(): void {
        this.queue = [];
        this.moveWasCancelled = false;
    }

    /**
     * Reset the cancellation flag for a new move.
     */
    resetCancellation(): void {
        this.moveWasCancelled = false;
    }

    /**
     * Get current queue size (for debugging).
     */
    getQueueSize(): number {
        return this.queue.length;
    }
}

/**
 * Helper functions to create effects more easily.
 */
export class EffectFactory {
    /**
     * Transform a piece at a square to a new type.
     */
    static transform(target: Square | string, newType: string, phase: EffectPhase = 'on-move', newColor?: string): Effect {
        return {
            type: 'transform',
            phase,
            target,
            params: { newType, newColor }
        };
    }

    /**
     * Remove a piece from a square.
     */
    static remove(square: Square, phase: EffectPhase = 'on-move'): Effect {
        return {
            type: 'remove',
            phase,
            target: square,
            params: {}
        };
    }

    /**
     * Spawn a new piece on a square.
     */
    static spawn(square: Square, pieceType: string, color: string, phase: EffectPhase = 'post-move', pieceId?: string): Effect {
        return {
            type: 'spawn',
            phase,
            target: square,
            params: { pieceType, color, pieceId }
        };
    }

    /**
     * Add a new piece for `source`: a copy of it ('This piece') or one of another type,
     * on `square` or, with `offset`, that far from where `source` ends up.
     */
    static clone(source: Piece, pieceType: string, sameSide: boolean, square: Square, offset?: { dx: number, dy: number }, phase: EffectPhase = 'after-move'): Effect {
        return {
            type: 'clone',
            phase,
            target: square,
            params: { source, pieceType, sameSide, offset }
        };
    }

    /**
     * Send a piece to the bench: its own side's, or with `sameSide` false the other side's.
     */
    static bench(source: Piece, sameSide: boolean, phase: EffectPhase = 'on-move'): Effect {
        return {
            type: 'bench',
            phase,
            target: source.position,
            params: { source, sameSide }
        };
    }

    /**
     * Move a piece from one square to another.
     */
    static move(from: Square, to: Square, phase: EffectPhase = 'on-move'): Effect {
        return {
            type: 'move',
            phase,
            target: from,
            params: { from, to }
        };
    }

    /**
     * Slide the piece standing on `square` along (dx, dy), up to `distance` squares.
     * `edge` is "fall" (slides off the board and is removed) or "stop".
     */
    static slide(square: Square, dx: number, dy: number, distance: number, edge: 'fall' | 'stop' = 'stop', pieceId?: string, phase: EffectPhase = 'post-move'): Effect {
        return {
            type: 'slide',
            phase,
            target: square,
            params: { dx, dy, distance, edge, pieceId }
        };
    }

    /**
     * Set the state of a square.
     */
    static setSquareState(square: Square, state: Partial<any>, phase: EffectPhase = 'post-move'): Effect {
        return {
            type: 'setSquareState',
            phase,
            target: square,
            params: { state }
        };
    }

    /**
     * Add a tag to a square.
     */
    static addSquareTag(square: Square, tag: string, phase: EffectPhase = 'post-move'): Effect {
        return {
            type: 'addSquareTag',
            phase,
            target: square,
            params: { tag }
        };
    }

    /**
     * Remove a tag from a square.
     */
    static removeSquareTag(square: Square, tag: string, phase: EffectPhase = 'post-move'): Effect {
        return {
            type: 'removeSquareTag',
            phase,
            target: square,
            params: { tag }
        };
    }

    /**
     * Cancel the current move.
     */
    static cancelMove(phase: EffectPhase = 'pre-move'): Effect {
        return {
            type: 'cancelMove',
            phase,
            target: '' as Square,
            params: {}
        };
    }

    /**
     * Declare a winner and end the game.
     */
    static win(winner: 'white' | 'black', phase: EffectPhase = 'post-move'): Effect {
        return {
            type: 'win',
            phase,
            target: '' as Square,
            params: { winner }
        };
    }

    /**
     * Explode all pieces within a radius.
     */
    static explode(square: Square, radius: number, phase: EffectPhase = 'on-move', source?: Piece): Effect {
        return {
            type: 'explode',
            phase,
            target: square,
            params: { radius, source }
        };
    }
}
