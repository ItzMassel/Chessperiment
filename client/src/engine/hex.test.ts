// Run with: npx tsx --test src/engine/hex.test.ts
import assert from 'node:assert/strict';
import { BoardClass } from './board';
import { Piece } from './piece';
import { GameSerializer } from './serialization';
import { Game } from './game';
import type { Square } from './types';

let passed = 0;
function check(name: string, fn: () => void) {
    fn();
    passed++;
    console.log(`ok - ${name}`);
}

// A hexagon of radius 5 around 0,0 (axial coordinates, so some are negative)
const active: Square[] = [];
for (let q = -5; q <= 5; q++) for (let r = -5; r <= 5; r++) if (Math.abs(q + r) <= 5) active.push(`${q},${r}`);

function hexBoard(pieces: Array<[Square, 'white' | 'black', string, any[]?]>) {
    const squares: Record<string, Piece | null> = {};
    for (const [square, color, type, rules] of pieces) squares[square] = Piece.create(`${square}_${type}`, type, color, square, rules ?? []);
    return new BoardClass(squares, active, 7, 7, 'hex');
}

// --- B5: hex bishops and queens see blockers on every diagonal --------------------------
const DIAGONALS: Array<[string, string, string]> = [
    // [target two diagonal steps away, square between, name]
    ['2,2', '1,1', 'dq = dr'],
    ['-2,-2', '-1,-1', 'dq = dr, backwards'],
    ['-4,2', '-2,1', 'dq = -2 dr'],
    ['4,-2', '2,-1', 'dq = -2 dr, other way'],
    ['2,-4', '1,-2', '2 dq = -dr'],
    ['-2,4', '-1,2', '2 dq = -dr, other way'],
];

check('a hex bishop does not jump over a piece on any of its six diagonals', () => {
    for (const [target, between, name] of DIAGONALS) {
        assert.ok(active.includes(target), target);
        const board = hexBoard([['0,0', 'white', 'bishop'], [between, 'black', 'pawn']]);
        assert.equal(board.getPiece('0,0')!.isValidMove('0,0', target, board), false, name);
        const clear = hexBoard([['0,0', 'white', 'bishop']]);
        assert.equal(clear.getPiece('0,0')!.isValidMove('0,0', target, clear), true, `${name} (clear)`);
    }
});

check('the reported case: 0,0 to -2,4 over a piece on -1,2', () => {
    const wide: Square[] = active;
    for (const type of ['bishop', 'queen']) {
        const squares: Record<string, Piece | null> = {
            '0,0': Piece.create('a', type, 'white', '0,0'),
            '-1,2': Piece.create('b', 'pawn', 'black', '-1,2'),
        };
        const board = new BoardClass(squares, wide, 7, 7, 'hex');
        assert.equal(board.getPiece('0,0')!.isValidMove('0,0', '-2,4', board), false, type);
        board.setPiece('-1,2', null);
        assert.equal(board.getPiece('0,0')!.isValidMove('0,0', '-2,4', board), true, `${type} (clear)`);
    }
});

check('a hex queen is also blocked on the rook lines', () => {
    const board = hexBoard([['0,0', 'white', 'queen'], ['0,1', 'black', 'pawn']]);
    assert.equal(board.getPiece('0,0')!.isValidMove('0,0', '0,2', board), false);
    assert.equal(board.getPiece('0,0')!.isValidMove('0,0', '0,1', board), true);
});

// --- C3: custom vector moves on hex boards -----------------------------------------------
check('custom pieces with vector moves move on hex boards', () => {
    const step = [{ kind: 'jump', x: 0, y: 1 }];
    const board = hexBoard([['0,0', 'white', 'dragon', step], ['1,-1', 'black', 'dragon', step]]);
    const white = board.getPiece('0,0')!;
    assert.equal(white.isValidMove('0,0', '0,-1', board), true, 'forward is towards smaller r for white');
    assert.equal(white.isValidMove('0,0', '0,1', board), false);
    const black = board.getPiece('1,-1')!;
    assert.equal(black.isValidMove('1,-1', '1,0', board), true, 'forward is towards bigger r for black');
});

check('a hex run stops at pieces and the edge of the board', () => {
    const run = [{ kind: 'run', x: 1, y: 0, count: 'n' }];
    const board = hexBoard([['-3,0', 'white', 'dragon', run], ['0,0', 'black', 'pawn']]);
    const piece = board.getPiece('-3,0')!;
    assert.equal(piece.isValidMove('-3,0', '-1,0', board), true);
    assert.equal(piece.isValidMove('-3,0', '0,0', board), true, 'captures');
    assert.equal(piece.isValidMove('-3,0', '1,0', board), false, 'not past the pawn');
});

check('a hex move can be played through the game', () => {
    const step = [{ kind: 'jump', x: 0, y: 1 }];
    const game = new Game(hexBoard([['0,0', 'white', 'dragon', step]]));
    assert.equal(game.makeMove('0,0', '0,-1'), true);
    assert.equal(game.getBoard().getPiece('0,-1')!.type, 'dragon');
});

// --- C2: saving and loading keeps whose turn it is ------------------------------------------
check('serialize / deserialize keeps the turn', () => {
    const board = new BoardClass(undefined, undefined, 8, 8);
    board.movePiece('e2', 'e4');
    assert.equal(board.getTurn(), 'black');
    const loaded = GameSerializer.deserialize(GameSerializer.serialize(board, { name: 'x' }));
    assert.equal(loaded.getTurn(), 'black');
    assert.equal(loaded.getPiece('e4')!.type, 'pawn');
    assert.equal(loaded.getPiece('e2'), null);
    // only the saved pieces are on the loaded board
    assert.equal(Object.values(loaded.getSquares()).filter(Boolean).length, 32);

    const fresh = GameSerializer.deserialize(GameSerializer.serialize(new BoardClass(), { name: 'y' }));
    assert.equal(fresh.getTurn(), 'white');
});

console.log(`\n${passed} passed`);
