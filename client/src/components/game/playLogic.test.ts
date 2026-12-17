// Run with:  npx tsx --test src/components/game/playLogic.test.ts   (from the client folder)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { BoardClass } from '../../engine/board';
import { Piece, CustomPiece } from '../../engine/piece';
import { Game } from '../../engine/game';
import type { Square } from '../../engine/types';
import {
    findCustomPieceDefinition, createPieceFromData, samePieceView,
    startHistory, recordMove, viewAt, boardAt, withoutLastMove, isViewingLive,
    applyIncomingMove, getPromotionChoices, needsPromotionChoice, getOutcome, describeGameEnded,
} from './playLogic';

const DRAGON = { id: 'p1', name: 'Dragon', rules: [{ kind: 'jump', x: 0, y: 1 }], logic: [], variables: [{ name: 'charge', value: 0 }] };
const FAKE_PAWN = { id: 'p2', name: 'Pawn', rules: [], logic: [] };

function standardGame(): Game {
    return new Game(new BoardClass());
}

function play(game: Game, ...moves: [string, string][]) {
    for (const [from, to] of moves) assert.equal(game.makeMove(from as Square, to as Square), true, `${from}-${to}`);
}

function boardWith(pieces: Record<string, Piece>, size = 8): BoardClass {
    const squares: Record<string, Piece | null> = {};
    for (let x = 0; x < size; x++) for (let y = 1; y <= size; y++) squares[`${String.fromCharCode(97 + x)}${y}`] = null;
    Object.assign(squares, pieces);
    return new BoardClass(squares as any, undefined, size, size);
}

test('findCustomPieceDefinition matches id, id_color and name, but never a standard type', () => {
    const list = [DRAGON, FAKE_PAWN];
    assert.equal(findCustomPieceDefinition(list, 'p1'), DRAGON);
    assert.equal(findCustomPieceDefinition(list, 'p1_white'), DRAGON);
    assert.equal(findCustomPieceDefinition(list, 'p1_black'), DRAGON);
    assert.equal(findCustomPieceDefinition(list, 'Dragon'), DRAGON);
    assert.equal(findCustomPieceDefinition(list, 'p2_black'), FAKE_PAWN);
    // a standard pawn is not the custom piece that is merely called "Pawn"
    assert.equal(findCustomPieceDefinition(list, 'pawn'), undefined);
    assert.equal(findCustomPieceDefinition(list, 'Pawn'), undefined);
    assert.equal(findCustomPieceDefinition(list, 'nothing'), undefined);
    assert.equal(findCustomPieceDefinition(undefined, 'p1'), undefined);
});

test('createPieceFromData: a custom piece placed as <id>_<color> gets its rules and its name', () => {
    const piece = createPieceFromData('x', 'p1_white', 'white', 'a1', [DRAGON]) as CustomPiece;
    assert.ok(piece instanceof CustomPiece);
    assert.equal(piece.name, 'Dragon');
    assert.equal(piece.rules.length, 1);
    assert.deepEqual(piece.variables, { charge: 0 });
    assert.equal(piece.isCustom, true);
});

test('createPieceFromData: standard pieces stay standard even if a custom piece has their name', () => {
    const pawn = createPieceFromData('x', 'pawn', 'white', 'a2', [FAKE_PAWN]);
    assert.equal(pawn.constructor.name, 'Pawn');
    assert.equal((pawn as any).isCustom, undefined);
    // a custom piece named "Pawn" without moves is no CustomPiece: it must not be flagged as one
    const placed = createPieceFromData('y', 'Pawn', 'white', 'a2', [FAKE_PAWN]);
    assert.equal(placed.constructor.name, 'Pawn');
    assert.equal((placed as any).isCustom, undefined);
    assert.equal(typeof (placed as any).executeLogic, 'undefined');
});

test('samePieceView notices variables (cooldown) that change', () => {
    const a = createPieceFromData('x', 'p1_white', 'white', 'a1', [DRAGON]);
    const b = a.clone();
    assert.equal(samePieceView(a, b), true);
    (b as any).variables = { charge: 0, cooldown: 2 };
    assert.equal(samePieceView(a, b), false);
});

test('history: a move that arrives while an old position is shown does not move the view', () => {
    const game = standardGame();
    let history = startHistory(game.getBoard());
    play(game, ['e2', 'e4']);
    history = recordMove(history, game.getBoard());
    assert.equal(history.viewIndex, 1, 'follows the live game');
    play(game, ['e7', 'e5']);
    history = recordMove(history, game.getBoard());
    history = viewAt(history, 0);
    assert.equal(isViewingLive(history), false);

    // the opponent moves while we look at the start position
    assert.equal(applyIncomingMove(game, { from: 'g1', to: 'f3' }), true);
    history = recordMove(history, game.getBoard());
    assert.equal(history.viewIndex, 0, 'stays on the old position');
    assert.equal(history.boards.length, 4);
    // going back to the latest shows the move of the opponent
    const latest = boardAt(history, history.boards.length - 1)!;
    assert.equal(latest.getPiece('f3' as Square)?.type.toLowerCase(), 'knight');
    assert.equal(latest.getPiece('g1' as Square), null);
    // the old position is untouched
    assert.equal(boardAt(history, 0)!.getPiece('e2' as Square)?.type.toLowerCase(), 'pawn');
});

test('undo restores turn, hasMoved, winner and history of the earlier position', () => {
    const game = standardGame();
    let history = startHistory(game.getBoard());
    play(game, ['e2', 'e4']);
    history = recordMove(history, game.getBoard());
    play(game, ['e7', 'e5']);
    history = recordMove(history, game.getBoard());
    assert.equal(game.getTurn(), 'white');

    const undone = withoutLastMove(history)!;
    const restored = boardAt(undone, undone.viewIndex)!;
    const restoredGame = new Game(restored);
    assert.equal(restoredGame.getTurn(), 'black', 'black moves again, not white');
    assert.equal(restored.getPiece('e5' as Square), null);
    assert.equal(restored.getPiece('e7' as Square)?.hasMoved, false);
    assert.equal(restored.getPiece('e4' as Square)?.hasMoved, true);
    assert.equal(restored.getHistory().length, 1);
    // the restored game can be played on
    assert.equal(restoredGame.makeMove('d7' as Square, 'd5' as Square), true);

    assert.equal(withoutLastMove(startHistory(game.getBoard())), null);
});

test('undo brings back a lost king and removes the winner', () => {
    const board = boardWith({
        e1: Piece.create('wk', 'king', 'white', 'e1' as Square),
        a8: Piece.create('bk', 'king', 'black', 'a8' as Square),
        a1: Piece.create('wr', 'rook', 'white', 'a1' as Square),
    });
    const game = new Game(board);
    let history = startHistory(board);
    game.forceMove('a1' as Square, 'a8' as Square);
    history = recordMove(history, game.getBoard());
    assert.equal(game.getWinner(), 'white');
    assert.equal(game.getGameStatus(), 'king-lost');
    const earlier = withoutLastMove(history)!;
    const restored = new Game(boardAt(earlier, earlier.viewIndex)!);
    assert.equal(restored.getWinner(), null);
    assert.notEqual(restored.getGameStatus(), 'king-lost');
    assert.equal(restored.getTurn(), 'white');
    assert.equal(restored.getBoard().getPiece('a8' as Square)?.type.toLowerCase(), 'king');
});

test('promotion: engine asks for a choice only for a legal pawn move onto the last row', () => {
    const board = boardWith({
        a7: Piece.create('wp', 'pawn', 'white', 'a7' as Square),
        e1: Piece.create('wk', 'king', 'white', 'e1' as Square),
        h8: Piece.create('bk', 'king', 'black', 'h8' as Square),
        h1: Piece.create('wn', 'knight', 'white', 'h1' as Square),
    });
    const game = new Game(board);
    assert.equal(needsPromotionChoice(game, 'a7' as Square, 'a8' as Square, true), true);
    assert.equal(needsPromotionChoice(game, 'a7' as Square, 'a6' as Square, true), false);
    assert.equal(needsPromotionChoice(game, 'a7' as Square, 'c8' as Square, true), false, 'illegal move');
    assert.equal(needsPromotionChoice(game, 'a7' as Square, 'c8' as Square, false), true, 'unchecked moves');
    assert.equal(needsPromotionChoice(game, 'h1' as Square, 'g3' as Square, true), false);

    // the choice reaches the engine, also for the opponent's forced move
    const forced = new Game(board.clone());
    assert.equal(applyIncomingMove(forced, { from: 'a7', to: 'a8', promotion: 'n' }), true);
    assert.equal(forced.getBoard().getPiece('a8' as Square)?.type.toLowerCase(), 'knight');
    assert.equal(game.makeMove('a7' as Square, 'a8' as Square, 'r'), true);
    assert.equal(game.getBoard().getPiece('a8' as Square)?.type.toLowerCase(), 'rook');
});

test('promotion choices: the four standard pieces plus custom pieces the engine accepts', () => {
    const board = boardWith({ e1: Piece.create('wk', 'king', 'white', 'e1' as Square) });
    board.pieceDefinitions = [DRAGON, { id: 'k', name: 'King', rules: [{ kind: 'jump', x: 1, y: 0 }] }, FAKE_PAWN] as any;
    const choices = getPromotionChoices(board, board.pieceDefinitions as any[]);
    assert.deepEqual(choices.slice(0, 4).map(c => c.value), ['q', 'r', 'b', 'n']);
    assert.deepEqual(choices.slice(4).map(c => c.name), ['Dragon']);
    assert.equal(board.resolvePromotionType('p1'), 'p1');
});

test('outcome: checkmate, stalemate, king lost and server fallback', () => {
    const mate = new Game(boardWith({
        a8: Piece.create('bk', 'king', 'black', 'a8' as Square),
        b7: Piece.create('wq', 'queen', 'white', 'b7' as Square),
        c6: Piece.create('wk', 'king', 'white', 'c6' as Square),
    }));
    mate.getBoard().setTurn('black');
    assert.deepEqual(getOutcome(mate), { kind: 'checkmate', winner: 'white' });

    const stale = new Game(boardWith({
        a8: Piece.create('bk', 'king', 'black', 'a8' as Square),
        c7: Piece.create('wq', 'queen', 'white', 'c7' as Square),
        c6: Piece.create('wk', 'king', 'white', 'c6' as Square),
    }));
    stale.getBoard().setTurn('black');
    assert.deepEqual(getOutcome(stale), { kind: 'stalemate' });

    const bare = new Game(boardWith({
        e1: Piece.create('wk', 'king', 'white', 'e1' as Square),
        e8: Piece.create('bk', 'king', 'black', 'e8' as Square),
    }));
    assert.deepEqual(getOutcome(bare), { kind: 'draw', reason: 'insufficient-material' });

    const running = standardGame();
    assert.equal(getOutcome(running), null);
    assert.deepEqual(getOutcome(running, 'ended'), { kind: 'ended' });

    const lost = new Game(boardWith({
        e1: Piece.create('wk', 'king', 'white', 'e1' as Square),
        e8: Piece.create('bk', 'king', 'black', 'e8' as Square),
        a1: Piece.create('wr', 'rook', 'white', 'a1' as Square),
        a8: Piece.create('br', 'rook', 'black', 'a8' as Square),
    }));
    lost.getBoard().setTurn('white');
    lost.forceMove('a1' as Square, 'a8' as Square);
    lost.getBoard().setTurn('black');
    lost.forceMove('a8' as Square, 'e8' as Square);
    assert.deepEqual(getOutcome(lost), { kind: 'king-lost', winner: 'white' });
});

test('describeGameEnded reads the result from the point of view of the player', () => {
    assert.deepEqual(describeGameEnded({ result: 'w', reason: 'Resigned' }, 'white'), { result: 'win', reason: 'resigned' });
    assert.deepEqual(describeGameEnded({ result: 'w', reason: 'Resigned' }, 'black'), { result: 'loss', reason: 'resigned' });
    assert.deepEqual(describeGameEnded({ result: '0', reason: 'stalemate' }, 'black'), { result: 'draw', reason: 'stalemate' });
    assert.deepEqual(describeGameEnded({ result: 'b', reason: 'custom rule' }, null), { result: 'ended', reason: 'custom' });
    assert.deepEqual(describeGameEnded({}, 'white'), { result: 'ended', reason: 'other' });
    assert.deepEqual(describeGameEnded(undefined, 'white'), { result: 'ended', reason: 'other' });
});
