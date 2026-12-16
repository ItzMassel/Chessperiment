# Chessperiment

An opensource web-based custom chess variant sandbox platform. Create custom boards, design unique pieces with a visual Blockly-based logic editor, define custom rules, and play online against friends or Stockfish AI.

## Contributing
Feel free to contribute, you can take a look at the [issues](https://github.com/ItzMassel/Chessperiment/issues?q=state%3Aopen%20label%3A%22good%20first%20issue%22) for inspiration. You should also [join the Discord!](https://discord.gg/ZNVHKZpnGh)

## Features

- **Board Editor** — Design custom boards with configurable dimensions, square or hex topologies, and active/inactive squares.
- **Bench** — Keep pieces off the board at the start. In the Board Editor each side gets a bench; when playing (local games for now), a player can drop a bench piece onto an empty square instead of making a move. In the advanced piece editor, the **bench** effect sends a piece back to the bench (its own, or the opponent's, so that a captured piece can be played again by the capturer).
- **Piece Editor** — Create custom pieces with a Scratch-like visual programming editor (Blockly). Define triggers (`on-move`, `on-capture`, `on-threat`, `on-turn-start`) and actions (`kill`, `transform`, `explode`, `win`, `prevent`, etc.).
- **Custom Game Engine** — Supports standard chess, custom movement rules, hex grids, piece state variables (cooldown, charge, mode), multi-cell pieces, square logic, and a full effect system.
- **Online Multiplayer** — Real-time gameplay via Socket.IO with room-based matchmaking, chat, and spectator support.
- **AI Opponent** — Play against Stockfish 17 at configurable difficulty levels (runs both server-side and client-side via WASM).
- **Marketplace** — Community hub for sharing and discovering custom boards, pieces, and game sets.
- **Authentication** — Sign in with Google or email/password via Firebase Auth.

## Tech Stack

| Layer | Technology |
|---|---|
| Frontend | Next.js 16 (React 19, App Router), TypeScript |
| Styling | Tailwind CSS v4, Radix UI, Framer Motion |
| Backend | Express 5 + Socket.IO 4 (Node.js) |
| Database/Auth | Firebase (Firestore, Auth) |
| Chess Engine | Stockfish 17 (WASM + Node.js pool) |
| Visual Editor | Google Blockly |
| AI | OpenAI SDK, DeepSeek API |
| I18n | next-intl (English, German) |

## Project Structure

```
client/          -- Next.js 16 frontend
  src/
    app/         -- App Router pages
    engine/      -- Custom chess engine (TypeScript)
    components/  -- React components
    context/     -- Socket, Auth, AI contexts
    lib/         -- Utilities (socket, firebase, grid)
    i18n/        -- Internationalization
    messages/    -- Translation files (en.json, de.json)
server/          -- Express + Socket.IO backend
  new_server.js  -- Main server entry
  engine-entry.js -- Bundles client/src/engine for the server (npm run build)
```

## Getting Started

### Prerequisites

- Node.js
- Redis (optional, for matchmaking persistence)

### Development

Run the dev launcher from the root:

```
Dev Chessperiment.bat
```

This starts both servers in separate windows:
- **Backend** on port 3002 (`server`)
- **Frontend** on port 3000 (`client`)

#### Individual Scripts

**Frontend** (from `client/`):
- `npm run dev` — Start Next.js dev server
- `npm run build` — Production build
- `npm run lint` — Run ESLint

**Backend** (from `server/`):
- `npm run dev` — Start with nodemon (auto-reload, also on engine changes)
- `npm start` — Build the engine and start the production server
- `npm run build` — Bundle `client/src/engine` into `build/engine.js`; run this before `node new_server.js`
- `npm test` — Build, then play custom games against the server

**Redis** (optional):
```
docker run -d -p 6379:6379 redis
```
## Links
[Website](https://chessperiment.app)
[Discord](https://discord.gg/ZNVHKZpnGh)

## License

See [LICENSE.md](LICENSE.md).
