// Run with: npx tsx src/engine/sendToBench.test.ts
import assert from 'node:assert/strict';
import { BoardClass, BENCH_SQUARE, PieceDefinition } from './board';
import { Piece, CustomPiece } from './piece';
import { Game } from './game';
import type { Square } from './types';

let passed = 0;
function check(name: string, fn: () => void) {
    fn();
    passed++;
    console.log(`ok - ${name}`);
}

const anyDirection = [{ kind: 'jump', x: 1, y: 1, modifier: 'sym' }, { kind: 'jump', x: 0, y: 1, modifier: 'sym' }];

const effect = (instanceId: string, id: string, socketValues: any, childId: string | null = null) =>
    ({ instanceId, id, type: 'effect', socketValues, childId });
const trigger = (id: string, childId: string, socketValues: any = {}) =>
    ({ instanceId: `t_${id}`, id, type: 'trigger', socketValues, childId });
const benchValues = (over: any = {}) => ({ target: 'Selected Piece', side: 'Same side', ...over });

const onMove = (over: any = {}) => [trigger('on-move', 'b'), effect('b', 'send-to-bench', benchValues(over))];
const onCaptured = (over: any = {}) => [trigger('on-is-captured', 'b', { by: 'Any' }), effect('b', 'send-to-bench', benchValues(over))];

const alien = (id: string, color: 'white' | 'black', square: Square, logic: any[]) =>
    new CustomPiece(id, 'Alien Pawn', color, square, anyDirection, logic, 'Alien Pawn');

function boardWith(pieces: Piece[], opts: { bench?: boolean, definitions?: PieceDefinition[] } = {}): BoardClass {
    const squares: Record<string, Piece | null> = {};
    for (const p of pieces) squares[p.position] = p;
    const board = new BoardClass(squares);
    board.benchEnabled = opts.bench ?? true;
    board.pieceDefinitions = opts.definitions || [];
    return board;
}

const at = (board: BoardClass, square: Square) => board.getPiece(square) as CustomPiece | null;
const kings = () => [Piece.create('wk', 'king', 'white', 'e1')!, Piece.create('bk', 'king', 'black', 'h8')!];

check('a piece sent to the bench leaves the board and waits there', () => {
    const board = boardWith([alien('a', 'white', 'd4', onMove())]);

    assert.equal(board.movePiece('d4', 'd5'), true);

    assert.equal(at(board, 'd4'), null);
    assert.equal(at(board, 'd5'), null, 'it never lands');
    const bench = board.getBench('white');
    assert.equal(bench.length, 1);
    assert.equal(bench[0].id, 'a');
    assert.equal(bench[0].position, BENCH_SQUARE);
    assert.equal(board.getBench('black').length, 0);
    assert.equal(board.getTurn(), 'black', 'the move still uses up the turn');
    assert.equal(board.getHistory().at(-1)!.pieceId, 'a');
});

check('the piece can be dropped again and keeps its variables', () => {
    const piece = alien('a', 'white', 'd4', onMove());
    piece.variables.charge = 3;
    const game = new Game(boardWith([piece, ...kings()]));

    assert.equal(game.makeMove('d4', 'd5'), true);
    assert.equal(game.makeMove('h8', 'h7'), true);

    assert.ok(game.getLegalDropSquares('a').includes('c3'));
    assert.equal(game.dropPiece('a', 'c3'), true);
    const dropped = game.getBoard().getPiece('c3') as CustomPiece;
    assert.equal(dropped.id, 'a');
    assert.equal(dropped.type, 'Alien Pawn');
    assert.equal(dropped.variables.charge, 3);
    assert.equal(game.getBoard().getBench().length, 0);
});

check('a captured piece goes to its own bench', () => {
    const board = boardWith([
        Piece.create('r', 'rook', 'white', 'a5')!,
        alien('v', 'black', 'e5', onCaptured()),
    ]);

    assert.equal(board.movePiece('a5', 'e5'), true);

    assert.equal(at(board, 'e5')!.id, 'r', 'the capture still happens');
    assert.equal(board.getBench('black').map(p => p.id).join(), 'v');
    assert.equal(board.getBench('white').length, 0);
});

check('sent to the other side, a captured piece joins the bench of the capturer', () => {
    const board = boardWith([
        Piece.create('r', 'rook', 'white', 'a5')!,
        alien('v', 'black', 'e5', onCaptured({ side: 'Opponent' })),
    ]);

    board.movePiece('a5', 'e5');

    assert.equal(board.getBench('black').length, 0);
    const [copy] = board.getBench('white');
    assert.ok(copy, 'white can drop it now');
    assert.equal(copy.type, 'Alien Pawn');
    assert.equal(copy.color, 'white');
    assert.equal(copy.position, BENCH_SQUARE);
    assert.notEqual(copy.id, 'v');
    assert.deepEqual((copy as CustomPiece).logic, (alien('x', 'white', 'a1', onCaptured({ side: 'Opponent' }))).logic);
});

check('the capturer can be sent away instead', () => {
    const board = boardWith([
        Piece.create('r', 'rook', 'white', 'a5')!,
        alien('v', 'black', 'e5', onCaptured({ target: 'Attacker' })),
    ]);

    assert.equal(board.movePiece('a5', 'e5'), true);

    assert.equal(at(board, 'e5')!.id, 'v', 'nothing was captured');
    assert.equal(board.getPiece('a5'), null);
    assert.equal(board.getBench('white').map(p => p.id).join(), 'r');
    assert.equal(board.getTurn(), 'black');
});

check('without a bench to drop from, the piece is just removed', () => {
    const board = boardWith([alien('a', 'white', 'd4', onMove())], { bench: false });

    assert.equal(board.movePiece('d4', 'd5'), true);

    assert.equal(at(board, 'd4'), null);
    assert.equal(at(board, 'd5'), null);
    assert.equal(board.getBench().length, 0);
});

check('a piece that was transformed first is the one on the bench', () => {
    const logic = [
        trigger('on-move', 't'),
        effect('t', 'transformation', { target: 'Queen' }, 'b'),
        effect('b', 'send-to-bench', benchValues()),
    ];
    const board = boardWith([alien('a', 'white', 'd4', logic)]);

    board.movePiece('d4', 'd5');

    assert.equal(at(board, 'd4'), null);
    const [benched] = board.getBench('white');
    assert.equal(benched.type.toLowerCase(), 'queen');
});

check('a king can wait on its own bench but never joins the other side', () => {
    const board = boardWith(kings());
    const king = board.getPiece('e1')!;

    assert.equal(board.canJoinBench(king, 'black'), false);
    assert.equal(board.sendToBench(king, 'black'), false);
    assert.equal(board.getPiece('e1'), king, 'nothing happened');
    assert.equal(board.getBench().length, 0);

    assert.equal(board.sendToBench(king), true);
    assert.equal(board.getPiece('e1'), null);
    assert.equal(board.getBench('white')[0], king);
});

check('a piece that is not on the board cannot be sent', () => {
    const board = boardWith([alien('a', 'white', 'd4', [])]);
    const ghost = alien('ghost', 'white', 'h1', []);
    assert.equal(board.sendToBench(ghost), false);
    assert.equal(board.getBench().length, 0);
});

check('undo takes the piece back from the bench', () => {
    const board = boardWith([alien('a', 'white', 'd4', onMove())]);
    board.movePiece('d4', 'd5');

    board.undo();

    assert.equal(at(board, 'd4')!.id, 'a');
    assert.equal(board.getBench().length, 0);
    assert.equal(board.getTurn(), 'white');
});

check('a copy of the board keeps the bench setting', () => {
    const board = boardWith([alien('a', 'white', 'd4', onMove())]);
    assert.equal(board.clone().benchEnabled, true);
    assert.equal(boardWith([], { bench: false }).clone().benchEnabled, false);

    // Trying a move on a copy (as the rules do for check) benches there and leaves the real board alone
    const copy = board.clone();
    copy.movePiece('d4', 'd5');
    assert.equal(copy.getBench().length, 1);
    assert.equal(board.getBench().length, 0);
    assert.equal(at(board, 'd4')!.id, 'a');
});

check('the other side gets the picture for its color', () => {
    const definitions: PieceDefinition[] = [{ name: 'Alien Pawn', imageWhite: 'white.png', imageBlack: 'black.png' }];
    const piece = alien('v', 'black', 'e5', onCaptured({ side: 'Opponent' }));
    piece.image = 'black.png';
    const board = boardWith([Piece.create('r', 'rook', 'white', 'a5')!, piece], { definitions });

    board.movePiece('a5', 'e5');

    assert.equal((board.getBench('white')[0] as CustomPiece).image, 'white.png');
});

check('a side with only benched pieces left is neither stalemated nor checkmated', () => {
    const board = boardWith([...kings(), alien('a', 'white', 'a1', onMove())]);
    const game = new Game(board);
    assert.equal(game.makeMove('a1', 'a2'), true);
    assert.equal(game.getBoard().getBench('white').length, 1);
    assert.equal(game.getGameStatus(), 'normal');
});

console.log(`\n${passed} passed`);
