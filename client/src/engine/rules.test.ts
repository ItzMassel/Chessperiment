// Run with: npx tsx --test src/engine/rules.test.ts
import assert from 'node:assert/strict';
import { BoardClass, PieceDefinition } from './board';
import { Piece, CustomPiece } from './piece';
import { Game } from './game';
import type { Square } from './types';

let passed = 0;
function check(name: string, fn: () => void) {
    fn();
    passed++;
    console.log(`ok - ${name}`);
}

/** A game from the given pieces: [square, color, type]. */
function gameWith(pieces: Array<[Square, 'white' | 'black', string]>, width = 8, definitions: PieceDefinition[] = []) {
    const squares: Record<string, Piece | null> = {};
    for (const [square, color, type] of pieces) squares[square] = Piece.create(`${square}_${color}_${type}`, type, color, square);
    const board = new BoardClass(squares, undefined, width, 8);
    board.pieceDefinitions = definitions;
    return new Game(board);
}

function play(game: Game, ...moves: string[]) {
    for (const move of moves) {
        const [from, to] = move.split('-');
        assert.equal(game.makeMove(from, to), true, `${move} should be legal`);
    }
}

const type = (game: Game, square: Square) => game.getBoard().getPiece(square)?.type ?? null;

// --- B1: en passant -----------------------------------------------------------
check('en passant removes the captured pawn', () => {
    const game = new Game();
    play(game, 'e2-e4', 'a7-a6', 'e4-e5', 'd7-d5', 'e5-d6');
    assert.equal(type(game, 'd6'), 'pawn');
    assert.equal(type(game, 'd5'), null, 'the pawn that moved two squares is gone');
    assert.equal(type(game, 'e5'), null);
});

check('en passant works for black too', () => {
    const game = new Game();
    play(game, 'a2-a3', 'd7-d5', 'a3-a4', 'd5-d4', 'e2-e4', 'd4-e3');
    assert.equal(type(game, 'e3'), 'pawn');
    assert.equal(type(game, 'e4'), null);
});

check('en passant is only possible right after the double step', () => {
    const game = new Game();
    play(game, 'e2-e4', 'a7-a6', 'e4-e5', 'd7-d5', 'h2-h3', 'h7-h6');
    assert.equal(game.makeMove('e5', 'd6'), false);
});

check('en passant can be undone', () => {
    const game = new Game();
    play(game, 'e2-e4', 'a7-a6', 'e4-e5', 'd7-d5', 'e5-d6');
    game.getBoard().undo();
    assert.equal(type(game, 'd5'), 'pawn');
    assert.equal(type(game, 'e5'), 'pawn');
    assert.equal(type(game, 'd6'), null);
});

// --- B2: castling -------------------------------------------------------------
const castle = (extra: Array<[Square, 'white' | 'black', string]> = [], width = 8) =>
    gameWith([['e1', 'white', 'king'], ['a1', 'white', 'rook'], ['h1', 'white', 'rook'], ['e8', 'black', 'king'], ...extra], width);

check('both castlings move king and rook', () => {
    const king = castle();
    play(king, 'e1-g1');
    assert.equal(type(king, 'g1'), 'king');
    assert.equal(type(king, 'f1'), 'rook');
    assert.equal(type(king, 'h1'), null);

    const queen = castle();
    play(queen, 'e1-c1');
    assert.equal(type(queen, 'c1'), 'king');
    assert.equal(type(queen, 'd1'), 'rook');
    assert.equal(type(queen, 'a1'), null);
});

check('no castling with something other than an own unmoved rook in the corner', () => {
    assert.equal(gameWith([['e1', 'white', 'king'], ['h1', 'white', 'knight'], ['e8', 'black', 'king']]).makeMove('e1', 'g1'), false);
    assert.equal(gameWith([['e1', 'white', 'king'], ['h1', 'black', 'rook'], ['e8', 'black', 'king']]).makeMove('e1', 'g1'), false);
    assert.equal(gameWith([['e1', 'white', 'king'], ['h1', 'white', 'queen'], ['e8', 'black', 'king']]).makeMove('e1', 'g1'), false);
});

check('no castling onto or over pieces, queenside needs b1 empty', () => {
    assert.equal(castle([['g1', 'black', 'bishop']]).makeMove('e1', 'g1'), false);
    assert.equal(castle([['f1', 'white', 'bishop']]).makeMove('e1', 'g1'), false);
    assert.equal(castle([['b1', 'white', 'knight']]).makeMove('e1', 'c1'), false);
    assert.equal(castle([['c1', 'black', 'bishop']]).makeMove('e1', 'c1'), false);
    assert.equal(castle([['d1', 'white', 'bishop']]).makeMove('e1', 'c1'), false);
    assert.equal(castle([['b1', 'black', 'knight']]).makeMove('e1', 'c1'), false);
});

check('no castling out of, through or into check, or after the king or rook moved', () => {
    assert.equal(castle([['e5', 'black', 'rook']]).makeMove('e1', 'g1'), false);
    assert.equal(castle([['f5', 'black', 'rook']]).makeMove('e1', 'g1'), false);
    assert.equal(castle([['g5', 'black', 'rook']]).makeMove('e1', 'g1'), false);
    const moved = castle();
    play(moved, 'h1-h2', 'e8-e7', 'h2-h1', 'e7-e8');
    assert.equal(moved.makeMove('e1', 'g1'), false);
    assert.equal(moved.makeMove('e1', 'c1'), true, 'the other rook is still unmoved');
});

check('castling finds the rooks on a 10-wide board', () => {
    const game = gameWith([['e1', 'white', 'king'], ['a1', 'white', 'rook'], ['j1', 'white', 'rook'], ['e8', 'black', 'king']], 10);
    play(game, 'e1-g1');
    assert.equal(type(game, 'g1'), 'king');
    assert.equal(type(game, 'f1'), 'rook');
    assert.equal(type(game, 'j1'), null);
    assert.equal(type(game, 'a1'), 'rook');

    const queenside = gameWith([['f1', 'white', 'king'], ['a1', 'white', 'rook'], ['f8', 'black', 'king']], 10);
    play(queenside, 'f1-d1');
    assert.equal(type(queenside, 'e1'), 'rook');
    assert.equal(type(queenside, 'a1'), null);
});

check('a custom piece named King castles', () => {
    const king = new CustomPiece('k', 'King', 'white', 'e1', [{ kind: 'jump', x: 1, y: 0, modifier: 'sym' }], [], 'King');
    const board = new BoardClass({ e1: king, h1: Piece.create('r', 'rook', 'white', 'h1'), e8: Piece.create('bk', 'king', 'black', 'e8') }, undefined, 8, 8);
    const game = new Game(board);
    assert.equal(game.makeMove('e1', 'g1'), true);
    assert.equal(type(game, 'f1'), 'rook');
});

// --- B3: promotion --------------------------------------------------------------
const promo = () => gameWith([['a7', 'white', 'pawn'], ['e1', 'white', 'king'], ['e8', 'black', 'king']]);

check('a pawn promotes to the chosen piece, a queen when it chose nothing', () => {
    for (const [asked, expected] of [['r', 'rook'], ['N', 'knight'], ['Bishop', 'bishop'], ['queen', 'queen'], [undefined, 'queen']] as const) {
        const game = promo();
        assert.equal(game.makeMove('a7', 'a8', asked), true, String(asked));
        assert.equal(type(game, 'a8'), expected, String(asked));
    }
});

check('a pawn cannot promote to a king, a pawn or nonsense: the move is refused', () => {
    for (const asked of ['k', 'king', 'pawn', 'p', 'dragon', '<script>']) {
        const game = promo();
        assert.equal(game.makeMove('a7', 'a8', asked), false, asked);
        assert.equal(type(game, 'a7'), 'pawn', asked);
        assert.equal(game.getTurn(), 'white');
    }
});

check('a custom piece of the project is an allowed promotion, a custom king is not', () => {
    const dragon: PieceDefinition = { name: 'Dragon', moves: [{ kind: 'jump', x: 1, y: 1, modifier: 'sym' }], logic: [] };
    const fakeKing: PieceDefinition = { name: 'King', moves: [{ kind: 'jump', x: 1, y: 0 }], logic: [] };
    const board = gameWith([['a7', 'white', 'pawn'], ['e1', 'white', 'king'], ['e8', 'black', 'king']], 8, [dragon, fakeKing]);
    assert.equal(board.makeMove('a7', 'a8', 'king'), false);
    assert.equal(board.makeMove('a7', 'a8', 'Dragon'), true);
    assert.equal(type(board, 'a8'), 'Dragon');
});

check('only a pawn on the last row promotes; the request is ignored otherwise', () => {
    const knight = gameWith([['b1', 'white', 'knight'], ['e1', 'white', 'king'], ['e8', 'black', 'king']]);
    assert.equal(knight.makeMove('b1', 'c3', 'q'), true);
    assert.equal(type(knight, 'c3'), 'knight');

    const pawn = gameWith([['a2', 'white', 'pawn'], ['e1', 'white', 'king'], ['e8', 'black', 'king']]);
    assert.equal(pawn.makeMove('a2', 'a3', 'k'), true);
    assert.equal(type(pawn, 'a3'), 'pawn');
});

check('replayed (forced) moves never fail on a bad promotion', () => {
    const game = promo();
    assert.equal(game.forceMove('a7', 'a8', 'k'), true);
    assert.equal(type(game, 'a8'), 'queen');
});

check('capturing promotion works for black', () => {
    const game = gameWith([['b2', 'black', 'pawn'], ['a1', 'white', 'rook'], ['h1', 'white', 'king'], ['h8', 'black', 'king']]);
    game.getBoard().setTurn('black');
    assert.equal(game.makeMove('b2', 'a1', 'n'), true);
    assert.equal(type(game, 'a1'), 'knight');
});

// --- E7: promotion on hex boards ---------------------------------------------------
check('on a hex board a pawn only promotes on the edge', () => {
    const active = ['0,0', '1,0', '0,1', '1,1', '0,2', '1,2'];
    const board = new BoardClass({ '0,2': Piece.create('p', 'pawn', 'white', '0,2'), '1,1': Piece.create('q', 'pawn', 'white', '1,1') }, active, 2, 3, 'hex');
    assert.equal(board.isPromotionMove('0,2', '0,1'), false);
    assert.equal(board.isPromotionMove('1,1', '1,0'), true);
});

// --- C1: nearest empty square --------------------------------------------------------
check('the nearest empty square is always on the board', () => {
    for (const corner of ['a1', 'h1', 'a8', 'h8']) {
        const board = new BoardClass({ [corner]: Piece.create('r', 'rook', 'white', corner) }, undefined, 8, 8);
        const nearest = board.findNearestEmptySquare(corner);
        assert.ok(nearest && board.isOnBoard(nearest), `${corner} -> ${nearest}`);
    }
});

// --- C4: a pawn made of logic attacks like a pawn ----------------------------------------
check('a logic-only pawn attacks the empty squares in front of it diagonally', () => {
    const logic = [{ instanceId: 't', type: 'trigger', id: 'on-move', socketValues: {}, childId: 'x' },
        { instanceId: 'x', type: 'effect', id: 'modify-var', socketValues: {} }];
    const blackPawn = Piece.create('p', 'pawn', 'black', 'g2', [], logic);
    assert.ok(blackPawn instanceof CustomPiece);
    const board = new BoardClass({ e1: Piece.create('k', 'king', 'white', 'e1'), h1: Piece.create('r', 'rook', 'white', 'h1'), g2: blackPawn }, undefined, 8, 8);
    assert.equal(blackPawn.canAttack('f1', board), true, 'f1 is empty');
    assert.equal(blackPawn.canAttack('g1', board), false);
    // the pawn on g2 attacks f1, which the king would castle through
    assert.equal(new Game(board).makeMove('e1', 'g1'), false);
});

// --- B13: the king does not walk onto a square that kills it ------------------------------
check('the king may not step on a square whose logic kills it', () => {
    const board = new BoardClass({ e1: Piece.create('k', 'king', 'white', 'e1'), e8: Piece.create('bk', 'king', 'black', 'e8') }, undefined, 8, 8);
    board.squareLogic = {
        e2: {
            squareId: 'e2', variables: {},
            logic: [
                { instanceId: 't', type: 'trigger', id: 'on-step', socketValues: {}, childId: 'k' },
                { instanceId: 'k', type: 'effect', id: 'kill', socketValues: {} },
            ],
        },
    };
    const game = new Game(board);
    assert.equal(game.makeMove('e1', 'e2'), false);
    assert.equal(game.makeMove('e1', 'd1'), true);
    // the simulation did not spend the square logic's own state
    assert.equal(type(game, 'e2'), null);
});

console.log(`\n${passed} passed`);
