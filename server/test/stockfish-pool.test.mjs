// The Stockfish pool, tried with a fake engine that can be slow, silent or crash.
// (A real Stockfish answers one position at the end.)
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { StockfishPool, stockfishPool } from "../stockfish-pool.js";

// Importing the pool starts the real engine: it is used by the last test and stopped afterwards
after(() => stockfishPool.shutdown());

const START = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1";
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * An engine that answers like Stockfish does: a `go` is answered with `bestmove` after `thinkMs`
 * (the first `silent` ones never are), and a `stop` makes the running search answer a little later.
 * With `deaf` it ignores `stop` too.
 */
function fakeEngine({ thinkMs = 5, silent = 0, deaf = false, answer = "e2e4" } = {}) {
  let goes = 0;
  const engine = {
    sent: [],
    quitted: false,
    onexit: null,
    goCallback: null,
    quit() {
      engine.quitted = true;
    },
    send(command, callback) {
      engine.sent.push(command);
      const word = command.split(" ")[0];
      if (word === "go") {
        const done = callback;
        engine.goCallback = done;
        if (++goes > silent) {
          setTimeout(() => {
            if (engine.goCallback === done) {
              engine.goCallback = null;
              done(`bestmove ${answer}`);
            }
          }, thinkMs);
        }
      } else if (word === "stop") {
        const done = engine.goCallback;
        if (done && !deaf) {
          engine.goCallback = null;
          setTimeout(() => done("bestmove a2a3"), 10); // the stopped search's last word
        }
      } else if (callback) {
        setTimeout(callback, 0);
      }
    },
  };
  return engine;
}

const withEngines = (options, ...makers) => {
  const engines = [];
  const pool = new StockfishPool({
    ...options,
    createEngine: () => {
      const engine = (makers[engines.length] || makers[makers.length - 1] || fakeEngine)();
      engines.push(engine);
      return engine;
    },
  });
  return { pool, engines };
};

test("requests are answered one after the other", async () => {
  const { pool, engines } = withEngines({}, () => fakeEngine({ thinkMs: 20 }));
  const answers = await Promise.all([pool.getBestMove(START, 1200), pool.getBestMove(START, 1200)]);
  assert.deepEqual(answers, ["e2e4", "e2e4"]);
  assert.equal(engines.length, 1);
  assert.equal(engines[0].sent.filter((c) => c.startsWith("go")).length, 2);
  pool.shutdown();
});

test("N13: a search that takes too long is stopped and fails, and its late answer is not given to the next request", async () => {
  const { pool, engines } = withEngines({ searchTimeoutMs: 60 }, () => fakeEngine({ silent: 1, answer: "d2d4" }));
  const slow = pool.getBestMove(START, 1200);
  const next = pool.getBestMove(START, 1200);
  await assert.rejects(slow, /timeout/);
  assert.equal(await next, "d2d4"); // not "a2a3", what the stopped search said last
  assert.equal(engines.length, 1, "the engine is kept, it stopped in time");
  const sent = engines[0].sent;
  assert.ok(sent.includes("stop"));
  // the next search only began once the stopped one had ended
  assert.ok(sent.indexOf("stop") < sent.lastIndexOf("ucinewgame"));
  pool.shutdown();
});

test("N13: a search that does not stop gets the engine restarted, the requests behind it are served", async () => {
  const { pool, engines } = withEngines(
    { searchTimeoutMs: 40, stopGraceMs: 40, restartIntervalMs: 0 },
    () => fakeEngine({ silent: 1, deaf: true }),
    () => fakeEngine(),
  );
  const hung = pool.getBestMove(START, 1200);
  const waiting = pool.getBestMove(START, 1200);
  await assert.rejects(hung, /timeout/);
  assert.equal(await waiting, "e2e4");
  assert.equal(engines.length, 2);
  assert.ok(engines[0].quitted);
  pool.shutdown();
});

test("N13: when the engine dies the running request fails and the next ones get a new engine", async () => {
  const { pool, engines } = withEngines(
    { restartIntervalMs: 0 },
    () => fakeEngine({ silent: 1 }),
    () => fakeEngine(),
  );
  const running = pool.getBestMove(START, 1200);
  const queued = pool.getBestMove(START, 1200);
  await sleep(30);
  engines[0].onexit(new Error("crashed"));
  await assert.rejects(running, /failed/);
  assert.equal(await queued, "e2e4");
  assert.ok(engines[0].quitted);
  assert.equal(engines.length, 2);
  assert.equal(await pool.getBestMove(START, 1200), "e2e4");
  pool.shutdown();
});

test("N13: an engine that cannot be started fails the requests instead of leaving them waiting", async () => {
  let attempts = 0;
  const pool = new StockfishPool({
    restartIntervalMs: 0,
    createEngine: () => {
      if (++attempts <= 2) throw new Error("no such file"); // when the pool is made and for the first request
      return fakeEngine();
    },
  });
  await assert.rejects(pool.getBestMove(START, 1200), /failed/);
  assert.equal(await pool.getBestMove(START, 1200), "e2e4");
  pool.shutdown();

  // an engine that never says it is ready
  const stuck = new StockfishPool({ startTimeoutMs: 50, createEngine: () => ({ send() {}, quit() {}, onexit: null }) });
  await assert.rejects(stuck.getBestMove(START, 1200), /failed/);
  stuck.shutdown();

  // a broken installation is not started again and again
  const broken = new StockfishPool({ restartIntervalMs: 60000, createEngine: () => null });
  await assert.rejects(broken.getBestMove(START, 1200), /available|failed/);
  broken.shutdown();
});

test("N13: too many waiting requests are refused at once", async () => {
  const { pool } = withEngines({ maxQueue: 2 }, () => fakeEngine({ thinkMs: 30 }));
  await sleep(20); // the engine is ready
  const answers = [pool.getBestMove(START, 1200), pool.getBestMove(START, 1200), pool.getBestMove(START, 1200)];
  await assert.rejects(pool.getBestMove(START, 1200), /busy/);
  assert.deepEqual(await Promise.all(answers), ["e2e4", "e2e4", "e2e4"]);
  pool.shutdown();
});

test("the real Stockfish answers with a move", { timeout: 30000 }, async () => {
  const move = await stockfishPool.getBestMove(START, 600);
  assert.match(move, /^[a-h][1-8][a-h][1-8][qrbn]?$/);
});
