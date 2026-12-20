// lib/socket.ts
import { io, Socket } from "socket.io-client";

let socket: Socket | null = null;

function getOrCreatePlayerId(): string {
  try {
    // Check if player ID exists in localStorage
    let playerId = localStorage.getItem("chess_player_id");
    
    if (!playerId) {
      // Generate a new unique player ID
      playerId = `player_${Date.now()}_${Math.random().toString(36).substring(2, 9)}`;
      localStorage.setItem("chess_player_id", playerId);
    }
    
    return playerId;
  } catch (e) {
    // Fallback if localStorage is blocked
    return `player_guest_${Date.now()}_${Math.random().toString(36).substring(2, 5)}`;
  }
}

// The server signs the player id it accepts. The id only proves who somebody is together with
// this token, which is sent with every register_player.
const TOKEN_KEY = "chess_player_token";

function readToken(): string | null {
  try {
    return localStorage.getItem(TOKEN_KEY);
  } catch (e) {
    return null;
  }
}

export function getSocket() {
  if (!socket) {
    // Previews and local dev set NEXT_PUBLIC_SOCKET_URL; production falls back to the API host.
    const configured = new URL(
      process.env.NEXT_PUBLIC_SOCKET_URL || "https://api.chessperiment.app"
    );
    const SOCKET_URL = configured.origin;
    socket = io(SOCKET_URL, {
      path: `${configured.pathname.replace(/\/$/, "")}/socket.io`,
      reconnection: true,
      reconnectionAttempts: Infinity,
      reconnectionDelay: 1000,
      reconnectionDelayMax: 10000,
      timeout: 20000,
    });
    // Every register_player (several components send one) carries the saved token
    const emit = socket.emit.bind(socket);
    (socket as any).emit = (event: string, ...args: any[]) => {
      if (event === "register_player") {
        const token = readToken();
        const data = args[0] && typeof args[0] === "object" ? args[0] : {};
        args[0] = token ? { ...data, token } : data;
      }
      return emit(event, ...args);
    };

    // The server tells which id and token it accepted (it makes up an id when it gets none)
    socket.on("player_registered", (data: { playerId?: string; token?: string }) => {
      try {
        if (data?.playerId) localStorage.setItem("chess_player_id", data.playerId);
        if (data?.token) localStorage.setItem(TOKEN_KEY, data.token);
      } catch (e) {}
    });

    // This id belongs to somebody else (it has no valid token here): start over with a new one
    socket.on("register_rejected", () => {
      try {
        localStorage.removeItem("chess_player_id");
        localStorage.removeItem(TOKEN_KEY);
      } catch (e) {}
      socket!.emit("register_player", { playerId: getOrCreatePlayerId() });
    });

    // Register player immediately on connection
    socket.on("connect", () => {
      console.log('✅ Socket connected to', SOCKET_URL);
      const playerId = getOrCreatePlayerId();
      console.log('📤 Registering player:', playerId);
      socket!.emit("register_player", { playerId });
    });

    socket.on("connect_error", (error) => {
      console.error('❌ Socket connection error:', error.message);
    });

    socket.on("disconnect", (reason) => {
      console.warn('⚠️ Socket disconnected:', reason);
      if (socket) {
        if (reason === "io server disconnect") {
          socket.connect();
        } else if (reason === "transport close") {
          socket.connect();
        }
      }
    });

    // Handle Chrome tab throttling: when the user switches back to this tab,
    // the socket may have been dropped meanwhile. Connect again if so. A socket that is still
    // connected is left alone: cutting a healthy connection made every game page join its room
    // again (and rebuild its board) each time the tab came back. A dead transport is noticed by
    // socket.io's own ping timeout, which reconnects.
    if (typeof document !== 'undefined') {
      document.addEventListener("visibilitychange", () => {
        if (document.visibilityState === "visible" && socket && !socket.connected) {
          socket.connect();
        }
      });
    }
  }
  return socket;
}
