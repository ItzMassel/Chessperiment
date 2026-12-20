// server/stockfish-pool.ts
// Keep stockfish-pool.js in step with this file: `npx tsc stockfish-pool.ts --target ES2020 --module ES2020
// --moduleResolution node --esModuleInterop --skipLibCheck --types node` writes it.
import path from "path";
import loadEngine from "./loadEngine.js";

export interface StockfishEngine {
  send: (command: string, callback?: (result: string) => void) => void;
  quit: () => void;
  /** Set by the pool: called when the engine process fails or exits. */
  onexit?: ((err?: Error) => void) | null;
}

export interface PoolOptions {
  /** Starts an engine (the real Stockfish unless a test hands in another one). */
  createEngine?: () => StockfishEngine | null;
  /** How long a search may take before it is stopped and its request fails. */
  searchTimeoutMs?: number;
  /** How long the engine may take to start. */
  startTimeoutMs?: number;
  /** How long a stopped search may take to say its last word before the engine is restarted. */
  stopGraceMs?: number;
  /** Requests that may wait for the engine; more are refused at once. */
  maxQueue?: number;
  /** Shortest time between two starts of the engine (a broken installation is not retried in a loop). */
  restartIntervalMs?: number;
  /** Time the engine is given per move (`go movetime`). */
  moveTimeMs?: number;
}

interface Request {
  id: number;
  fen: string;
  difficulty: number;
  resolve: (move: string | null) => void;
  reject: (err: Error) => void;
  timer?: ReturnType<typeof setTimeout>;
  abandoned?: boolean;
}

const numberFrom = (value: string | undefined, fallback: number) => {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? n : fallback;
};

export class StockfishPool {
  private engine: StockfishEngine | null = null;
  private isInitialized = false;
  private isStarting = false;
  private startTimer: ReturnType<typeof setTimeout> | null = null;
  private lastStart = 0;
  private current: Request | null = null; // the request the engine is working on
  private graceTimer: ReturnType<typeof setTimeout> | null = null;
  private queue: Request[] = [];
  private nextId = 1;
  private closed = false;
  private options: Required<Omit<PoolOptions, "createEngine">> & Pick<PoolOptions, "createEngine">;

  constructor(options: PoolOptions = {}) {
    this.options = {
      createEngine: options.createEngine,
      searchTimeoutMs: options.searchTimeoutMs ?? numberFrom(process.env.STOCKFISH_TIMEOUT_MS, 10000),
      startTimeoutMs: options.startTimeoutMs ?? 20000,
      stopGraceMs: options.stopGraceMs ?? 2000,
      maxQueue: options.maxQueue ?? numberFrom(process.env.STOCKFISH_MAX_QUEUE, 50),
      restartIntervalMs: options.restartIntervalMs ?? 1000,
      moveTimeMs: options.moveTimeMs ?? numberFrom(process.env.STOCKFISH_MOVETIME_MS, 5000),
    };
    this.startEngine();
  }

  private createEngine(): StockfishEngine | null {
    if (this.options.createEngine) return this.options.createEngine();
    const stockfishPath = path.join(
      process.cwd(),
      "node_modules",
      "stockfish",
      "src",
      "stockfish-17.1-lite-single-03e3232.js" // Use LITE version for lower memory
    );
    return loadEngine(stockfishPath) as StockfishEngine;
  }

  /** Starts the engine and gets it ready. Does nothing while one is running or starting. */
  private startEngine() {
    if (this.closed || this.engine || this.isStarting) return;
    this.isStarting = true;
    this.lastStart = Date.now();
    let engine: StockfishEngine | null = null;
    try {
      engine = this.createEngine();
      if (!engine) throw new Error("Failed to load engine");
      this.engine = engine;
      engine.onexit = (err) => this.engineFailed(engine!, err || new Error("Stockfish exited"));

      this.startTimer = setTimeout(
        () => this.engineFailed(engine!, new Error("Stockfish did not start in time")),
        this.options.startTimeoutMs
      );
      this.startTimer.unref?.();

      // Configure with memory limits
      engine.send("uci", () => {
        // CRITICAL: Set hash table to 32MB (good balance for server)
        engine!.send("setoption name Hash value 32", () => {
          // Limit threads to 2 for better multi-game handling
          engine!.send("setoption name Threads value 2", () => {
            engine!.send("isready", () => {
              if (this.engine !== engine) return; // replaced or failed meanwhile
              if (this.startTimer) clearTimeout(this.startTimer);
              this.startTimer = null;
              this.isStarting = false;
              this.isInitialized = true;
              console.log("[Stockfish Pool] Engine initialized with memory limits");
              this.processQueue();
            });
          });
        });
      });
    } catch (error) {
      console.error("[Stockfish Pool] Failed to initialize engine:", error);
      if (engine && this.engine === engine) this.engineFailed(engine, error as Error);
      else this.engineFailed(null, error as Error);
    }
  }

  /** The engine died, did not start or went silent: everything waiting for it is told, the engine is dropped. */
  private engineFailed(engine: StockfishEngine | null, err: Error) {
    if (engine && engine !== this.engine) return; // an engine we already dropped
    console.error("[Stockfish Pool] Engine failed:", err?.message || err);
    const failed = this.engine;
    const wasRunning = this.isInitialized;
    this.engine = null;
    this.isInitialized = false;
    this.isStarting = false;
    if (this.startTimer) clearTimeout(this.startTimer);
    this.startTimer = null;
    if (this.graceTimer) clearTimeout(this.graceTimer);
    this.graceTimer = null;
    if (failed) {
      failed.onexit = null;
      try {
        failed.quit();
      } catch (e) {
        // already gone
      }
    }

    // The search that was running fails. So does everything waiting when the engine could not even be
    // started (or the pool shuts down); the requests waiting behind a running engine go to the next one.
    const keepQueue = wasRunning && !this.closed;
    const waiting = [...(this.current && !this.current.abandoned ? [this.current] : []), ...(keepQueue ? [] : this.queue)];
    this.current = null;
    if (!keepQueue) this.queue = [];
    for (const request of waiting) {
      if (request.timer) clearTimeout(request.timer);
      request.reject(new Error("Stockfish engine failed"));
    }
    if (keepQueue) this.processQueue();
  }

  private processQueue() {
    if (this.closed || this.current || this.queue.length === 0) return;
    if (!this.engine) {
      // Start a new engine for the waiting requests (not more often than restartIntervalMs)
      if (Date.now() - this.lastStart < this.options.restartIntervalMs) {
        const waiting = this.queue;
        this.queue = [];
        for (const request of waiting) request.reject(new Error("Stockfish engine is not available"));
        return;
      }
      this.startEngine();
      return;
    }
    if (!this.isInitialized) return; // processQueue runs again when it is ready
    const next = this.queue.shift();
    if (next) this.search(next, this.engine);
  }

  private search(request: Request, engine: StockfishEngine) {
    this.current = request;
    request.timer = setTimeout(() => this.searchTimedOut(request, engine), this.options.searchTimeoutMs);

    const skillLevel = Math.max(0, Math.min(20, Math.floor((request.difficulty - 400) / 100)));
    const depth = Math.max(1, Math.min(15, Math.floor(request.difficulty / 150)));
    try {
      engine.send(`setoption name Skill Level value ${skillLevel}`);
      engine.send("ucinewgame");
      engine.send(`position fen ${request.fen}`);
      // Add movetime limit for safety
      engine.send(`go depth ${depth} movetime ${this.options.moveTimeMs}`, (result: string) =>
        this.searchDone(request, engine, result)
      );
    } catch (error) {
      this.engineFailed(engine, error as Error);
    }
  }

  /** The engine answered a `go`. Only the request it is working on can use the answer. */
  private searchDone(request: Request, engine: StockfishEngine, result: string) {
    if (engine !== this.engine || request !== this.current) return; // an answer nobody waits for
    if (request.timer) clearTimeout(request.timer);
    if (this.graceTimer) clearTimeout(this.graceTimer);
    this.graceTimer = null;
    this.current = null;
    if (!request.abandoned) {
      const match = String(result).match(/bestmove\s+(\S+)/);
      const bestMove = match ? match[1] : null;
      request.resolve(bestMove && bestMove !== "(none)" ? bestMove : null);
    }
    this.processQueue();
  }

  /** A search took too long: it is stopped and its request fails. The engine takes the next one once it has stopped. */
  private searchTimedOut(request: Request, engine: StockfishEngine) {
    if (engine !== this.engine || request !== this.current || request.abandoned) return;
    console.error("[Stockfish Pool] Move timeout");
    request.abandoned = true;
    request.reject(new Error("Stockfish move timeout"));
    try {
      engine.send("stop");
    } catch (error) {
      this.engineFailed(engine, error as Error);
      return;
    }
    // Its last bestmove ends the search (see searchDone). If that never comes, the engine is started again.
    this.graceTimer = setTimeout(
      () => this.engineFailed(engine, new Error("Stockfish did not stop")),
      this.options.stopGraceMs
    );
    this.graceTimer.unref?.();
  }

  /** The best move (like "e2e4") of a position, null when there is none. Rejects when the engine fails or takes too long. */
  async getBestMove(fen: string, difficulty: number): Promise<string | null> {
    if (this.closed) throw new Error("Stockfish pool is shut down");
    if (this.queue.length >= this.options.maxQueue) throw new Error("Stockfish is busy");
    return new Promise((resolve, reject) => {
      this.queue.push({ id: this.nextId++, fen, difficulty, resolve, reject });
      this.processQueue();
    });
  }

  shutdown() {
    this.closed = true;
    const engine = this.engine;
    this.engineFailed(engine, new Error("Stockfish pool is shut down"));
  }
}

// Singleton instance
export const stockfishPool = new StockfishPool();

// Cleanup on process exit
process.on("SIGINT", () => {
  stockfishPool.shutdown();
  process.exit();
});
