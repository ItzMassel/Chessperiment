import { type Square } from './types'
import { ValidatorClass } from './rules'
import { BoardClass } from './board'
import { isInsufficientMaterial, isFiftyMoveDraw, isThreefoldRepetition } from './draw'

export type GameStatus = 'checkmate' | 'stalemate' | 'check' | 'normal' | 'king-lost' | 'draw';
export type DrawReason = 'insufficient-material' | 'threefold-repetition' | 'fifty-move' | 'no-kings';

export class Game {
    private board: BoardClass;
    private validator: ValidatorClass;

    constructor(customBoard?: BoardClass) {
        this.board = customBoard || new BoardClass();
        this.validator = new ValidatorClass(this.board);
        // A side can only lose a king it had
        this.board.noteKings();
    }

    makeMove(from: Square, to: Square, promotion?: string): boolean {
        if (this.validator.isLegal(from, to, promotion)) {
            return this.board.movePiece(from, to, promotion);
        }
        return false;
    }

    forceMove(from: Square, to: Square, promotion?: string): boolean {
        return this.board.movePiece(from, to, promotion, true);
    }

    getBoard(): BoardClass {
        return this.board;
    }

    getTurn(): "white" | "black" {
        return this.board.getTurn();
    }

    getLegalMoves(color?: 'white' | 'black'): { from: Square, to: Square }[] {
        return this.validator.getLegalMoves(color || this.getTurn());
    }

    /** Whether the side (the one to move by default) has a legal move. Stops at the first one found. */
    hasAnyLegalMove(color?: 'white' | 'black'): boolean {
        return this.validator.hasLegalMove(color || this.getTurn());
    }

    /**
     * 'king-lost' when a side lost its king (see getWinner), 'draw' when the game is drawn
     * without being stalemate (see getDrawReason). Checkmate and stalemate come first.
     */
    getGameStatus(): GameStatus {
        this.board.updateKingStatus();
        if (this.board.lostKing) return 'king-lost';

        const turn = this.board.getTurn();
        const inCheck = this.validator.isInCheck(turn);
        if (!this.validator.hasLegalMove(turn)) {
            return inCheck ? 'checkmate' : 'stalemate';
        }
        if (this.getDrawReason()) return 'draw';
        return inCheck ? 'check' : 'normal';
    }

    /** Why the game is drawn by the rules of chess other than stalemate, or null. */
    getDrawReason(): DrawReason | null {
        if (this.board.lostKing === 'both') return 'no-kings';
        if (isInsufficientMaterial(this.board)) return 'insufficient-material';
        if (isThreefoldRepetition(this.board)) return 'threefold-repetition';
        if (isFiftyMoveDraw(this.board)) return 'fifty-move';
        return null;
    }

    /** The side that has won: by a "win" of custom logic or because the other side lost its king. */
    getWinner(): 'white' | 'black' | null {
        this.board.updateKingStatus();
        return this.board.winner ?? null;
    }

    isCheckmate(): boolean {
        return this.getGameStatus() === 'checkmate';
    }

    isStalemate(): boolean {
        return this.getGameStatus() === 'stalemate';
    }

    isDraw(): boolean {
        const status = this.getGameStatus();
        return status === 'stalemate' || status === 'draw' || (status === 'king-lost' && !this.getWinner());
    }

    isGameOver(): boolean {
        const status = this.getGameStatus();
        return status === 'checkmate' || status === 'stalemate' || status === 'king-lost' || status === 'draw';
    }
}
