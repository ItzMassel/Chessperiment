// Run with: npx tsx src/engine/clone.test.ts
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

const anyDirection = [{ kind: 'jump', x: 1, y: 1, modifier: 'sym' }, { kind: 'jump', x: 0, y: 1, modifier: 'sym' }];

const effect = (instanceId: string, id: string, socketValues: any, childId: string | null = null) =>
    ({ instanceId, id, type: 'effect', socketValues, childId });
const trigger = (id: string, childId: string, socketValues: any = {}) =>
    ({ instanceId: `t_${id}`, id, type: 'trigger', socketValues, childId });
const cloneValues = (over: any = {}) =>
    ({ piece: 'This piece', where: 'Where it came from', right: 0, forward: 1, side: 'Same side', ...over });

const onCaptureQueen = (over: any = {}) => [trigger('on-captured', 'c', { by: 'Queen' }), effect('c', 'clone', cloneValues(over))];
const onMove = (over: any = {}) => [trigger('on-move', 'c'), effect('c', 'clone', cloneValues(over))];

const alien = (id: string, color: 'white' | 'black', square: Square, logic: any[]) =>
    new CustomPiece(id, 'Alien Pawn', color, square, anyDirection, logic, 'Alien Pawn');

function boardWith(pieces: Piece[], definitions: PieceDefinition[] = []): BoardClass {
    const squares: Record<string, Piece | null> = {};
    for (const p of pieces) squares[p.position] = p;
    const board = new BoardClass(squares);
    board.pieceDefinitions = definitions;
    return board;
}

const at = (board: BoardClass, square: Square) => board.getPiece(square) as CustomPiece | null;

check('alien pawn takes a queen and leaves a new alien pawn behind', () => {
    const pawn = alien('a', 'white', 'd4', onCaptureQueen());
    pawn.image = 'white.png';
    const board = boardWith([pawn, Piece.create('q', 'queen', 'black', 'e5')!]);

    assert.equal(board.movePiece('d4', 'e5'), true);

    assert.equal(at(board, 'e5')!.id, 'a');
    const copy = at(board, 'd4')!;
    assert.ok(copy, 'a copy stands on the square the pawn left');
    assert.notEqual(copy.id, 'a');
    assert.equal(copy.type, 'Alien Pawn');
    assert.equal(copy.color, 'white');
    assert.equal(copy.position, 'd4');
    assert.equal(copy.hasMoved, true);
    assert.equal(copy.image, 'white.png');
    assert.deepEqual(copy.logic, pawn.logic);
    assert.equal(board.getHistory().at(-1)!.pieceId, 'a');
});

check('capturing anything else does not clone', () => {
    const board = boardWith([alien('a', 'white', 'd4', onCaptureQueen()), Piece.create('r', 'rook', 'black', 'e5')!]);
    board.movePiece('d4', 'e5');
    assert.equal(at(board, 'd4'), null);
});

check('the copy can clone again, with its own id', () => {
    const board = boardWith([
        alien('a', 'white', 'd4', onCaptureQueen()),
        Piece.create('q1', 'queen', 'black', 'e5')!,
        Piece.create('q2', 'queen', 'black', 'c5')!,
        Piece.create('k', 'king', 'black', 'h8')!,
    ]);
    board.movePiece('d4', 'e5');
    board.movePiece('h8', 'h7');
    const first = at(board, 'd4')!.id;
    board.movePiece('d4', 'c5');
    assert.equal(at(board, 'c5')!.id, first);
    const second = at(board, 'd4')!;
    assert.ok(second);
    assert.equal(new Set(['a', first, second.id]).size, 3);
});

check('a clone-once limit carries over to the copy, a cooldown does not', () => {
    // if clones < 1: clones += 1, clone; then cooldown 2
    const logic = [
        trigger('on-captured', 'if', { by: 'Any' }),
        { instanceId: 'if', id: 'if', type: 'effect', socketValues: { left: { type: 'variable', name: 'clones' }, op: '<', right: 1 }, thenChildId: 'm', childId: 'cd' },
        effect('m', 'modify-var', { varName: { type: 'variable', name: 'clones', variableOnly: true }, op: '+=', value: 1 }, 'c'),
        effect('c', 'clone', cloneValues()),
        effect('cd', 'cooldown', { duration: 2 }),
    ];
    const board = boardWith([
        alien('a', 'white', 'd4', logic),
        Piece.create('p1', 'pawn', 'black', 'e5')!,
        Piece.create('p2', 'pawn', 'black', 'c5')!,
        Piece.create('k', 'king', 'black', 'h8')!,
    ]);
    board.movePiece('d4', 'e5');
    const copy = at(board, 'd4')!;
    assert.equal(copy.variables.clones, 1);
    assert.equal(copy.variables.cooldown, undefined);
    assert.notEqual(copy.variables, at(board, 'e5')!.variables);

    board.movePiece('h8', 'h7');
    board.movePiece('d4', 'c5');
    assert.equal(at(board, 'd4'), null, 'the copy has used up its parent\'s limit');
});

check('offset counts from where the piece lands, forward per colour', () => {
    const white = boardWith([alien('a', 'white', 'd4', onMove({ where: 'Offset', right: 1, forward: 2 }))]);
    white.movePiece('d4', 'd5');
    assert.ok(at(white, 'e7'));
    assert.equal(at(white, 'd4'), null);

    const black = boardWith([alien('a', 'black', 'd5', onMove({ where: 'Offset', right: 1, forward: 2 }))]);
    black.movePiece('d5', 'd4');
    assert.ok(at(black, 'e2'));
});

check('an occupied, disabled or off-board target clones nothing', () => {
    const count = (b: BoardClass) => Object.values(b.getSquares()).filter(Boolean).length;

    const occupied = boardWith([alien('a', 'white', 'd4', onMove({ where: 'Offset', right: 1, forward: 0 })), Piece.create('r', 'rook', 'white', 'e5')!]);
    occupied.movePiece('d4', 'd5');
    assert.equal(count(occupied), 2);
    assert.equal(at(occupied, 'e5')!.id, 'r');

    const disabled = boardWith([alien('a', 'white', 'd4', onMove())]);
    disabled.setSquareState('d4', { ...disabled.getSquareState('d4'), disabled: true });
    disabled.movePiece('d4', 'd5');
    assert.equal(count(disabled), 1);

    const off = boardWith([alien('a', 'white', 'h4', onMove({ where: 'Offset', right: 1, forward: 0 }))]);
    off.movePiece('h4', 'h5');
    assert.equal(count(off), 1);
});

check('another piece type and the opponent side come from the project definitions', () => {
    const egg: PieceDefinition = { id: 'x1', name: 'Egg', moves: anyDirection, logic: [], imageWhite: 'we.png', imageBlack: 'be.png' };
    const board = boardWith([alien('a', 'white', 'd4', onMove({ piece: 'Egg', side: 'Opponent' }))], [egg]);
    board.movePiece('d4', 'd5');
    const made = at(board, 'd4')!;
    assert.equal(made.type, 'Egg');
    assert.equal(made.color, 'black');
    assert.equal(made.image, 'be.png');
    assert.deepEqual(made.variables, {});

    const standard = boardWith([alien('a', 'white', 'd4', onMove({ piece: 'Knight' }))]);
    standard.movePiece('d4', 'd5');
    assert.equal(standard.getPiece('d4')!.type, 'knight');
});

check('an opponent copy of this piece gets the other picture', () => {
    const def: PieceDefinition = { name: 'Alien Pawn', imageWhite: 'w.png', imageBlack: 'b.png' };
    const pawn = alien('a', 'white', 'd4', onMove({ side: 'Opponent' }));
    pawn.image = 'w.png';
    const board = boardWith([pawn], [def]);
    board.movePiece('d4', 'd5');
    assert.equal(at(board, 'd4')!.color, 'black');
    assert.equal(at(board, 'd4')!.image, 'b.png');
});

check('prevent stops the clone along with the move', () => {
    for (const action of ['Jump Back', 'Nearest Square', 'Share Square']) {
        const logic = [trigger('on-captured', 'c', { by: 'Any' }), effect('c', 'clone', cloneValues({ where: 'Offset', right: 1, forward: 0 }), 'p'), effect('p', 'prevent', { action })];
        const board = boardWith([alien('a', 'white', 'd4', logic), Piece.create('q', 'queen', 'black', 'e5')!]);
        board.movePiece('d4', 'e5');
        const aliens = Object.values(board.getSquares()).filter(p => p?.type === 'Alien Pawn');
        assert.equal(aliens.length, 1, action);
    }
});

check('a captured piece has no square it came from, but can clone at an offset', () => {
    const logic = (values: any) => [trigger('on-is-captured', 'c', { by: 'Any' }), effect('c', 'clone', cloneValues(values))];
    const came = boardWith([Piece.create('q', 'queen', 'white', 'd4')!, alien('a', 'black', 'e5', logic({}))]);
    came.movePiece('d4', 'e5');
    assert.equal(came.getPiece('d4'), null);

    const offset = boardWith([Piece.create('q', 'queen', 'white', 'd4')!, alien('a', 'black', 'e5', logic({ where: 'Offset', right: -1, forward: 0 }))]);
    offset.movePiece('d4', 'e5');
    assert.equal(at(offset, 'd5')!.type, 'Alien Pawn');
});

check('a king does not clone itself', () => {
    const king = new CustomPiece('k', 'king', 'white', 'd4', anyDirection, onMove(), 'king');
    const board = boardWith([king]);
    board.movePiece('d4', 'd5');
    assert.equal(board.getPiece('d4'), null);
});

check('legality check sees the copy: it keeps a pin line closed', () => {
    // The pawn on e4 shields its king on e1 from the rook on e8
    const build = (logic: any[]) => boardWith([
        Piece.create('k', 'king', 'white', 'e1')!,
        alien('a', 'white', 'e4', logic),
        Piece.create('r', 'rook', 'black', 'e8')!,
        Piece.create('q', 'queen', 'black', 'd5')!,
    ]);
    assert.equal(new Game(build([])).makeMove('e4', 'd5'), false);
    assert.equal(new Game(build(onCaptureQueen())).makeMove('e4', 'd5'), true);
});

check('an offset still counts from the landing square after a transformation', () => {
    const logic = [
        trigger('on-move', 'tr'),
        effect('tr', 'transformation', { target: 'Queen' }, 'c'),
        effect('c', 'clone', cloneValues({ where: 'Offset', right: 1, forward: 0 })),
    ];
    const board = boardWith([alien('a', 'white', 'd4', logic)]);
    board.movePiece('d4', 'd6');
    assert.equal(at(board, 'e6')!.type, 'Alien Pawn');
});

const transformInto = (target: string) => [trigger('on-move', 'tr'), effect('tr', 'transformation', { target })];

check('transforming into a custom piece gives it its moves, logic and picture', () => {
    const egg: PieceDefinition = { id: 'x1', name: 'Egg', moves: anyDirection, logic: onMove(), imageWhite: 'we.png', imageBlack: 'be.png' };
    const board = boardWith([alien('a', 'black', 'd5', transformInto('Egg'))], [egg]);
    board.movePiece('d5', 'd4');
    const made = at(board, 'd4')!;
    assert.equal(made.type, 'Egg');
    assert.equal(made.color, 'black');
    assert.equal(made.image, 'be.png');
    assert.deepEqual(made.logic, egg.logic);
    assert.equal(made.isValidMove('d4', 'd3', board), true);
});

check('transforming into a redesigned standard piece uses the project\'s design', () => {
    const queen: PieceDefinition = { id: 'x2', name: 'Queen', moves: anyDirection, logic: [], imageWhite: 'my-queen.png' };
    const board = boardWith([alien('a', 'white', 'd4', transformInto('Queen'))], [queen]);
    board.movePiece('d4', 'd5');
    assert.equal(at(board, 'd5')!.image, 'my-queen.png');
});

check('transforming into a piece that no longer exists changes nothing', () => {
    const board = boardWith([alien('a', 'white', 'd4', transformInto('Deleted'))]);
    board.movePiece('d4', 'd5');
    assert.equal(at(board, 'd5')!.type, 'Alien Pawn');
});

const pawnOn = (square: Square) => Piece.create('p', 'pawn', 'white', square)!;

check('promotion builds the project\'s own queen, from a name or a chess letter', () => {
    const queen: PieceDefinition = { id: 'x2', name: 'Queen', moves: anyDirection, logic: [], imageWhite: 'my-queen.png' };
    for (const promotion of ['q', 'Queen', 'queen']) {
        const board = boardWith([pawnOn('d7')], [queen]);
        board.movePiece('d7', 'd8', promotion);
        assert.equal(at(board, 'd8')!.image, 'my-queen.png', promotion);
    }

    const standard = boardWith([pawnOn('d7')]);
    standard.movePiece('d7', 'd8', 'n');
    assert.equal(standard.getPiece('d8')!.type, 'knight');
});

check('logic of the promoted piece acts on the piece, not on what it captures', () => {
    const egg: PieceDefinition = { name: 'Egg', moves: anyDirection, logic: [] };
    const queen: PieceDefinition = { name: 'Queen', moves: anyDirection, logic: transformInto('Egg') };
    const board = boardWith([pawnOn('d7'), Piece.create('r', 'rook', 'black', 'e8')!], [queen, egg]);
    board.movePiece('d7', 'e8', 'q');
    assert.equal(at(board, 'e8')!.type, 'Egg');
    assert.equal(at(board, 'e8')!.color, 'white');
    assert.equal(at(board, 'd7'), null);
});

check('a blocked promotion move leaves the pawn and does not use up the turn', () => {
    const blocker = [trigger('on-is-captured', 'p', { by: 'Any' }), effect('p', 'prevent', { action: 'Jump Back' })];
    const board = boardWith([pawnOn('d7'), alien('a', 'black', 'e8', blocker)]);
    assert.equal(board.movePiece('d7', 'e8', 'q'), false);
    assert.equal(board.getPiece('d7')!.type, 'pawn');
    assert.equal(board.getHistory().length, 0);
});

check('a promotion is ignored unless a pawn reaches the far row', () => {
    const early = boardWith([pawnOn('d5')]);
    early.movePiece('d5', 'd6', 'q');
    assert.equal(early.getPiece('d6')!.type, 'pawn');

    const rook = boardWith([Piece.create('r', 'rook', 'white', 'd7')!]);
    rook.movePiece('d7', 'd8', 'q');
    assert.equal(rook.getPiece('d8')!.type, 'rook');
});

check('undo removes the copy', () => {
    const board = boardWith([alien('a', 'white', 'd4', onMove())]);
    board.movePiece('d4', 'd5');
    board.undo();
    assert.equal(at(board, 'd5'), null);
    assert.equal(at(board, 'd4')!.id, 'a');
});

console.log(`\n${passed} passed`);
