// context/SocketContext.tsx
"use client";

import { createContext, useContext, useEffect, useState } from "react";
import { getSocket } from "@/lib/socket";
import type { Socket } from "socket.io-client";

interface SocketContextValue {
  socket: Socket | null;
  isConnected: boolean;
  /** The server has accepted this connection's player (player_registered), so room requests are tied to it */
  isRegistered: boolean;
}

const SocketContext = createContext<SocketContextValue | null>(null);

export function SocketProvider({ children }: { children: React.ReactNode }) {
  const [socket, setSocket] = useState<Socket | null>(null);
  const [isConnected, setIsConnected] = useState(false);
  const [isRegistered, setIsRegistered] = useState(false);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const s = getSocket();
    setSocket(s);

    const onConnect = () => setIsConnected(true);
    const onDisconnect = () => { setIsConnected(false); setIsRegistered(false); };
    const onRegistered = () => setIsRegistered(true);

    s.on("connect", onConnect);
    s.on("disconnect", onDisconnect);
    s.on("player_registered", onRegistered);

    if (s.connected) setIsConnected(true);

    // Backup: when the tab becomes visible after being backgrounded (Chrome throttling),
    // re-register the player to ensure the server has the latest socket mapping.
    const handleVisibility = () => {
      if (document.visibilityState === "visible" && s.connected) {
        const playerId = localStorage.getItem("chess_player_id");
        if (playerId) {
          s.emit("register_player", { playerId });
        }
      }
    };
    document.addEventListener("visibilitychange", handleVisibility);

    return () => {
      s.off("connect", onConnect);
      s.off("disconnect", onDisconnect);
      s.off("player_registered", onRegistered);
      document.removeEventListener("visibilitychange", handleVisibility);
    };
  }, []);

  return (
    <SocketContext.Provider value={{ socket, isConnected, isRegistered }}>
      {children}
    </SocketContext.Provider>
  );
}

export function useSocket() {
  const ctx = useContext(SocketContext);
  if (ctx === null) {
    throw new Error("useSocket must be used inside SocketProvider");
  }
  return ctx.socket;
}

export function useSocketConnection() {
  const ctx = useContext(SocketContext);
  if (ctx === null) {
    throw new Error("useSocketConnection must be used inside SocketProvider");
  }
  return ctx.isConnected;
}

export function useSocketRegistered() {
  const ctx = useContext(SocketContext);
  if (ctx === null) {
    throw new Error("useSocketRegistered must be used inside SocketProvider");
  }
  return ctx.isRegistered;
}
