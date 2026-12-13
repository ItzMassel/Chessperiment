import { BoardClass } from '../board';
import { Piece } from '../piece';
import { toCoords, toSquare } from '../utils';
import { EffectFactory, EffectExecutor } from '../effects';

interface LogicPiece extends Piece {
    logic: any[];
    variables: Record<string, any>;
    isCustom: boolean;
    executeLogic: (type: string, context: any, board: BoardClass) => void;
}

export class LogicRunner {
    // Prevent infinite recursion
    private static pendingTriggers: Array<{ pieceId: string, type: string, context: any }> = [];
    private static isExecuting: boolean = false;
    private static MAX_ITERATIONS = 20;
    
    // Effect executor for enqueueing effects
    private static effectExecutor: EffectExecutor | null = null;

    static setEffectExecutor(executor: EffectExecutor | null) {
        this.effectExecutor = executor;
    }

    static getEffectExecutor(): EffectExecutor | null {
        return this.effectExecutor;
    }

    // "Ask user" prompts that are waiting on a player's answer. Keyed by a per-prompt id so
    // the remainder of a block chain can be resumed once the UI reports back which option
    // was picked (see the 'ask-user' case in runBlock and answerUser() below).
    private static pendingAsks: Map<string, { piece: LogicPiece, childId: string | undefined, context: any, board: BoardClass }> = new Map();

    /**
     * Resume a block chain that was paused on an 'ask-user' block, now that the player
     * has picked an answer. Stores the answer in the piece's `answer` variable and
     * continues executing the rest of the chain from where it left off.
     */
    static answerUser(askId: string, answer: string) {
        const pending = this.pendingAsks.get(askId);
        if (!pending) return;
        this.pendingAsks.delete(askId);

        pending.piece.variables['answer'] = answer;

        if (pending.childId) {
            this.runBlock(pending.piece, pending.childId, pending.context, pending.board);
        }
    }

    /** For a host that has nobody to ask (the game server): forget the waiting prompts. */
    static discardPendingAsks() {
        this.pendingAsks.clear();
    }

    static execute(piece: LogicPiece, triggerType: string, context: any, board: BoardClass, effectExecutor?: EffectExecutor) {
        if (!piece.logic || !Array.isArray(piece.logic)) return;
        
        // Use provided executor or stored one
        if (effectExecutor) {
            this.effectExecutor = effectExecutor;
        }

        // Queue trigger if already executing
        if (this.isExecuting) {
            this.pendingTriggers.push({ pieceId: piece.id, type: triggerType, context });
            return;
        }

        this.isExecuting = true;
        this.executeInternal(piece, triggerType, context, board);

        // Process queue
        let iterations = 0;
        while (this.pendingTriggers.length > 0 && iterations < this.MAX_ITERATIONS) {
            const pending = this.pendingTriggers.shift()!;
            // Fetch piece again in case it changed/moved
            const currentPiece = board.getPiece(pending.context.square || piece.position); 
            // Fallback to original piece instance if living on board, but 'piece' ref might be stale if it moved?
            // Actually 'piece' objects are mutated in this engine mostly.
            // But if we look up by ID it's safer.
            // For now, let's use the pieces passed or find them.
            
            // To keep it simple: just run on the original piece object reference if possible, 
            // or find it in board if needed. 
            // Since pieces are objects, we can just use the object if it's still valid.
            const targetPiece = (currentPiece?.id === pending.pieceId) ? currentPiece : piece;
            
            if (targetPiece && (targetPiece as any).isCustom) {
                this.executeInternal(targetPiece as LogicPiece, pending.type, pending.context, board);
            }
            iterations++;
        }

        if (this.pendingTriggers.length > 0) {
            console.warn('[LogicRunner] Infinite loop risk loop detected. Clearing queue.');
            this.pendingTriggers = [];
        }

        this.isExecuting = false;
    }

    // Fires only triggers with checkFrequency === 'every-square' for the given triggerType.
    // Used when a sliding piece passes through intermediate squares.
    static executeForIntermediateSquare(piece: LogicPiece, triggerType: string, context: any, board: BoardClass) {
        if (!piece.logic || !Array.isArray(piece.logic)) return;

        const triggers = piece.logic.filter((b: any) =>
            b.type === 'trigger' && b.id === triggerType && b.checkFrequency === 'every-square'
        );

        for (const trigger of triggers) {
            if (this.evaluateTriggerCondition(piece, trigger, context, board)) {
                if (trigger.childId) {
                    this.runBlock(piece, trigger.childId, context, board);
                }
            }
        }
    }

    private static executeInternal(piece: LogicPiece, triggerType: string, context: any, board: BoardClass) {
        // Fallback for renamed triggers
        let targetType = triggerType;
        if (triggerType === 'on-is-captured') {
            // Fires on the victim only
            const triggers = piece.logic.filter((b: any) =>
                b.type === 'trigger' && (b.id === 'on-is-captured' || b.id === 'on-capture')
            );
            for (const trigger of triggers) {
                if (this.evaluateTriggerCondition(piece, trigger, context, board)) {
                    if (trigger.childId) {
                        this.runBlock(piece, trigger.childId, context, board);
                    }
                }
            }
            return;
        }

        if (triggerType === 'on-captured') {
            // Fires on the attacker only (when this piece captures another)
            const triggers = piece.logic.filter((b: any) =>
                b.type === 'trigger' && b.id === 'on-captured'
            );
            for (const trigger of triggers) {
                if (this.evaluateTriggerCondition(piece, trigger, context, board)) {
                    if (trigger.childId) {
                        this.runBlock(piece, trigger.childId, context, board);
                    }
                }
            }
            return;
        }

        const triggers = piece.logic.filter((b: any) => b.type === 'trigger' && b.id === targetType);
        
        for (const trigger of triggers) {
            if (this.evaluateTriggerCondition(piece, trigger, context, board)) {
                if (trigger.childId) {
                    this.runBlock(piece, trigger.childId, context, board);
                }
            }
        }
    }

    private static evaluateTriggerCondition(piece: LogicPiece, trigger: any, context: any, board: BoardClass): boolean {
        const vals = this.resolveSocketValues(piece, trigger.socketValues);

        // Helper for piece matching
        const matchesType = (p: Piece | null, expected: string) => {
            if (!expected || expected === 'Any') return true;
            if (!p) return false;
            const pType = p.type.toLowerCase();
            const pName = p.name.toLowerCase();
            const exp = expected.toLowerCase();
            return pType === exp || pType.startsWith(exp + '_') || pName === exp || pName.startsWith(exp + '_');
        };

        switch (trigger.id) {
            case 'on-is-captured':
            case 'on-capture':
                // Fires on the victim: match against the attacker type
                if (context.attacker && context.attacker.id !== piece.id) {
                    return matchesType(context.attacker, vals.by);
                }
                return false;

            case 'on-captured':
                // Fires on the attacker: match against the captured piece type
                if (context.capturedPiece && context.capturedPiece.id !== piece.id) {
                    return matchesType(context.capturedPiece, vals.by);
                }
                return false;

            case 'on-threat': // Passive: I am threatened BY ...
                return matchesType(context.attacker, vals.by);

            case 'on-move':
                return true; // No conditions on the move trigger itself usually

            case 'on-environment':
                const [col, row] = toCoords(piece.position);
                const isWhiteSquare = (col + row) % 2 === 0;
                
                // Check square tag conditions
                if (vals.condition === 'White Square') return isWhiteSquare;
                if (vals.condition === 'Black Square') return !isWhiteSquare;
                if (vals.condition === 'Is Attacked') return context.isAttacked || false;
                
                // Check square tags from context
                if (context.squareTags && vals.tag) {
                    return context.squareTags.includes(vals.tag);
                }
                
                return true;

            case 'on-var':
                if (vals.varName) {
                    const current = piece.variables[vals.varName] || 0;
                    return this.evaluateComparison(current, vals.op, vals.value);
                }
                return false;

            default:
                return true;
        }
    }

    // Shared comparison logic for 'on-var' triggers and 'if' blocks.
    // Compares numerically when both sides look like numbers, otherwise falls back to string equality.
    private static evaluateComparison(left: any, op: string, right: any): boolean {
        const isNumber = left !== '' && right !== '' && left !== undefined && right !== undefined &&
            !isNaN(Number(left)) && !isNaN(Number(right));

        if (isNumber) {
            const l = Number(left);
            const r = Number(right);
            switch (op) {
                case '==': return l === r;
                case '!=': return l !== r;
                case '>': return l > r;
                case '<': return l < r;
                case '>=': return l >= r;
                case '<=': return l <= r;
                default: return false;
            }
        } else {
            const l = String(left);
            const r = String(right);
            switch (op) {
                case '==': return l === r;
                case '!=': return l !== r;
                default: return false; // Ordered comparison not supported for text
            }
        }
    }

    private static runBlock(piece: LogicPiece, blockId: string, context: any, board: BoardClass) {
        const block = piece.logic.find((b: any) => b.instanceId === blockId);
        if (!block) return;

        const vals = this.resolveSocketValues(piece, block.socketValues, context, board);

        switch (block.id) {
            case 'kill':
                const isAttackerTarget = vals.target === 'Attacker';
                const targetPiece = isAttackerTarget ? context.attacker : piece;
                
                if (targetPiece && this.effectExecutor) {
                    const tPos = targetPiece.position;
                    
                    // Enqueue remove effect instead of direct mutation
                    this.effectExecutor.enqueue(EffectFactory.remove(tPos, 'on-move'));

                    // If the piece itself or the active attacker is killed, enqueue cancelMove
                    if (targetPiece.id === piece.id || (context.attacker && targetPiece.id === context.attacker.id)) {
                        context.movePrevented = true;
                    }
                }
                break;

            case 'transformation':
                if (vals.target && this.effectExecutor) {
                    // Enqueue transform effect instead of direct mutation
                    this.effectExecutor.enqueue(EffectFactory.transform(
                        piece.position,
                        vals.target,
                        'on-move',
                        piece.color
                    ));
                }
                break;

            case 'modify-var':
                if (vals.varName && vals.op && vals.value !== undefined) {
                    const current = piece.variables[vals.varName] || 0;
                    const val = Number(vals.value); // Operations imply numbers usually
                    if (!isNaN(val)) {
                        let next = Number(current);
                        if (vals.op === '+=') next += val;
                        else if (vals.op === '-=') next -= val;
                        else if (vals.op === '=') next = val;
                        piece.variables[vals.varName] = next;
                        
                        // Recursive check
                        this.execute(piece, 'on-var', {}, board);
                    } else if (vals.op === '=') {
                        // Text assignment
                        piece.variables[vals.varName] = vals.value;
                        this.execute(piece, 'on-var', {}, board);
                    }
                }
                break;

            case 'cooldown':
                if (vals.duration) {
                    const d = Number(vals.duration);
                    if (d > 0) piece.variables['cooldown'] = d; 
                }
                break;

            case 'explode':
                if (vals.radius !== undefined && this.effectExecutor) {
                    this.effectExecutor.enqueue(EffectFactory.explode(
                        piece.position,
                        Number(vals.radius),
                        'on-move'
                    ));
                }
                break;

            // Removed 'charge' and 'mode' as per Step 1, but if they exist in old logic we ignore or support generic mod-var.

            case 'prevent':
                // Enqueue cancelMove effect for pre-move phase
                if (this.effectExecutor) {
                    this.effectExecutor.enqueue(EffectFactory.cancelMove('pre-move'));
                }
                context.prevented = true;
                context.movePrevented = true;
                context.capturePrevented = true;
                context.preventAction = vals.action || 'Jump Back';
                break;

            case 'win':
                // The board announces the win from these context flags once the logic has run
                // (queueing a win effect as well would announce it twice).
                context.gameWon = true;
                context.winner = piece.color;
                break;

            case 'move': {
                const step = this.moveStep(vals.direction, piece, context);
                const distance = Number(vals.distance);
                if (step && distance > 0) {
                    // Wherever the piece is when its effects run: on the square it was just played to
                    const where = typeof context.to === 'string' ? context.to : piece.position;
                    const effect = EffectFactory.slide(
                        where, step[0], step[1], distance,
                        vals.edge === 'Fall off the board' ? 'fall' : 'stop',
                        piece.id,
                        'post-move'
                    );
                    if (this.effectExecutor) {
                        this.effectExecutor.enqueue(effect);
                    } else {
                        // Not in the middle of a move (e.g. a turn trigger): do it right away
                        const now = new EffectExecutor();
                        now.enqueue(effect);
                        now.processPhase('post-move', board);
                    }
                }
                break;
            }

            case 'clone': {
                // A king that copies itself would leave a second king that check ignores
                if (piece.type.toLowerCase() === 'king') break;

                let square = '';
                let offset: { dx: number, dy: number } | undefined;
                if (vals.where === 'Offset') {
                    // Black's forward is towards rank 1; right is the board's right for both colours
                    const forward = piece.color === 'black' ? -1 : 1;
                    offset = {
                        dx: Math.trunc(Number(vals.right) || 0),
                        dy: Math.trunc(Number(vals.forward) || 0) * forward
                    };
                } else {
                    // Only the piece that is moving has a square it came from (the victim of a
                    // capture sees the attacker's)
                    const isMover = !context.attacker || context.attacker.id === piece.id;
                    if (!isMover || typeof context.from !== 'string') break;
                    square = context.from;
                }

                const effect = EffectFactory.clone(
                    piece, vals.piece || 'This piece', vals.side !== 'Opponent', square, offset
                );
                if (this.effectExecutor) {
                    this.effectExecutor.enqueue(effect);
                } else {
                    // Not in the middle of a move (e.g. after "ask user"): do it right away
                    const now = new EffectExecutor();
                    now.enqueue(effect);
                    now.processPhase('after-move', board);
                }
                break;
            }

            case 'tell-user':
                board.triggerEffect('tell-user', piece.position, { message: vals.message || '' });
                break;

            case 'if': {
                const result = this.evaluateComparison(vals.left, vals.op, vals.right);
                const branchId = result ? block.thenChildId : block.elseChildId;
                if (branchId) {
                    this.runBlock(piece, branchId, context, board);
                }
                break;
            }

            case 'ask-user': {
                const options = String(vals.options || '')
                    .split(',')
                    .map((o: string) => o.trim())
                    .filter(Boolean);
                const askId = `ask_${piece.id}_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;

                this.pendingAsks.set(askId, { piece, childId: block.childId, context, board });
                board.triggerEffect('ask-user', piece.position, {
                    id: askId,
                    question: vals.question || '',
                    options
                });

                // Pause here: the rest of this chain resumes from answerUser() once the
                // player picks an option, so skip the trailing childId call below.
                return;
            }
        }

        if (block.childId) {
            this.runBlock(piece, block.childId, context, board);
        }
    }

    /**
     * The (dx, dy) a "move" block pushes the piece along, or null when it cannot be told
     * (e.g. "Move direction" outside of a move).
     * Black's forward is towards rank 1, mirrored like in the move notation.
     */
    private static moveStep(direction: string, piece: Piece, context: any): [number, number] | null {
        const forward = piece.color === 'black' ? -1 : 1;
        switch (direction) {
            case 'Forward': return [0, forward];
            case 'Backward': return [0, -forward];
            case 'Left': return [-1, 0];
            case 'Right': return [1, 0];
            case 'Reverse direction':
            case 'Move direction':
            default: {
                const travel = this.travelDirection(context);
                if (!travel) return null;
                return direction === 'Reverse direction' ? [-travel[0], -travel[1]] : travel;
            }
        }
    }

    /**
     * The direction the piece just travelled, as the smallest whole step on that line:
     * a rook move of 3 squares along a file gives (0, 1), a bishop move gives (1, 1),
     * a knight move repeats its jump.
     */
    private static travelDirection(context: any): [number, number] | null {
        if (!context || typeof context.from !== 'string' || typeof context.to !== 'string') return null;
        const [fromX, fromY] = toCoords(context.from);
        const [toX, toY] = toCoords(context.to);
        const dx = toX - fromX;
        const dy = toY - fromY;
        if (dx === 0 && dy === 0) return null;
        const gcd = (a: number, b: number): number => (b === 0 ? a : gcd(b, a % b));
        const g = gcd(Math.abs(dx), Math.abs(dy));
        return [dx / g, dy / g];
    }

    /**
     * What is on the square one step beyond where the piece lands, in its direction of travel:
     * "empty", "friend", "enemy" or "edge" (off the board, or a hole in it).
     * Read through the built-in variable "ahead".
     */
    private static aheadState(piece: Piece, context: any, board: BoardClass): string {
        const travel = this.travelDirection(context);
        if (!travel || board.gridType !== 'square') return 'edge';
        const [toX, toY] = toCoords(context.to);
        const x = toX + travel[0];
        const y = toY + travel[1];
        if (x < 0 || y < 0 || x >= board.width || y >= board.height) return 'edge';
        const square = toSquare([x, y], !String(context.to).includes(','));
        if (!board.isActive(square)) return 'edge';
        const there = board.getPiece(square);
        if (!there || there.id === piece.id) return 'empty';
        return there.color === piece.color ? 'friend' : 'enemy';
    }

    // Resolves values from sockets, handling dynamic variables (dropped variables)
    private static resolveSocketValues(piece: LogicPiece, socketValues: any, context?: any, board?: BoardClass): any {
        const resolved: any = {};
        if (!socketValues) return resolved;

        for (const [key, val] of Object.entries(socketValues)) {
            if (val && typeof val === 'object' && (val as any).type === 'random') {
                // "Random Number" value block: re-rolled on every read, never cached, so
                // the same block yields a fresh value each time the logic that uses it runs.
                const { min, max } = val as any;
                const lo = Math.min(Number(min) || 0, Number(max) || 0);
                const hi = Math.max(Number(min) || 0, Number(max) || 0);
                resolved[key] = lo + Math.floor(Math.random() * (hi - lo + 1));
            } else if (val && typeof val === 'object' && (val as any).type === 'variable') {
                const varObj = val as any;
                const varName = varObj.name;
                
                // If it's explicitly a variable-only field (target name) or the key is 'varName'
                if (varObj.variableOnly || key === 'varName') {
                    resolved[key] = varName;
                } else {
                    // Handle built-in coordinate variables
                    if (varName === 'x') {
                        const [col] = toCoords(piece.position);
                        resolved[key] = col;
                    } else if (varName === 'y') {
                        const [, row] = toCoords(piece.position);
                        resolved[key] = row;
                    } else if (varName === 'ahead' && context && board) {
                        resolved[key] = this.aheadState(piece, context, board);
                    } else {
                        resolved[key] = piece.variables[varName] !== undefined ? piece.variables[varName] : 0;
                    }
                }
            } else {
                resolved[key] = val;
            }
        }
        return resolved;
    }
}
