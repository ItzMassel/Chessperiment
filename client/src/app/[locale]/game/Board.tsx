"use client";
import Image from "next/image";
import { pieces, getPieceImage, PieceType } from "./Data";
import { Hand, MessageSquare, Info, History, Shield, Trophy, User, Gamepad2, Settings, ChevronLeft, ChevronRight, X, User2, MonitorOff, UserPlus, Crown, AlertCircle, Check } from "lucide-react";
import PieceRenderer from "@/components/game/PieceRenderer";
import { BoardClass } from '@/engine/board';
import { Piece as EngPiece } from '@/engine/piece';
import { Square as EngSquare } from '@/engine/types';
import type { Project } from '@/types/Project';
import { useState, useEffect, useRef, memo, useMemo, useCallback } from "react";
import { useSession } from "next-auth/react";
import { useTranslations } from "next-intl";
import { useRouter, useParams } from "next/navigation";
import Back from "./Back";
import GameEndEffect from "./GameEndEffect";
import GameSidebar from "./GameSidebar";
import {
  DndContext,
  DragEndEvent,
  DragStartEvent,
  useDraggable,
  useDroppable,
  DragOverlay,
  useSensor,
  useSensors,
  PointerSensor,
  TouchSensor,
} from "@dnd-kit/core";
import Toast from "./Toast";
import "./Board.css";
import { useSocket, useSocketConnection, useSocketRegistered } from "@/context/SocketContext";

import filter from "leo-profanity";
import { Chess } from "chess.js";
import { useStockfish } from "@/hooks/useStockfish";
import { START_FEN, truncateHistory, findRewindIndex, isLegalPromotion, outcomeForSide } from "./gameLogic";

type Square = string;

// Helpers
const parseFen = (fen: string): PieceType[] => {
  if (!fen || fen.trim() === "") return pieces;
  const [placement] = fen.split(' ');
  const rows = placement.split('/');
  const newPieces: PieceType[] = [];
  const files = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'];

  rows.forEach((row, rowIndex) => {
    let colIndex = 0;
    for (const char of row) {
      if (/\d/.test(char)) {
        colIndex += parseInt(char);
      } else {
        const color = char === char.toUpperCase() ? 'white' : 'black';
        const typeMap: Record<string, string> = {
          'p': 'Pawn', 'r': 'Rook', 'n': 'Knight', 'b': 'Bishop', 'q': 'Queen', 'k': 'King'
        };
        const type = typeMap[char.toLowerCase()];
        const position = `${files[colIndex]}${8 - rowIndex}`;
        newPieces.push({
          position,
          type: type as any,
          color,
          size: 80 // Default, updated later
        });
        colIndex++;
      }
    }
  });
  return newPieces;
};

const getGamePieceScale = (type: string) => {
  switch (type.toLowerCase()) {
    case "king": return 0.96;
    case "queen": return 0.94;
    case "bishop": return 0.88;
    case "knight": return 0.88;
    case "rook": return 0.82;
    case "pawn": return 0.78;
    default: return 0.85;
  }
};

const DraggablePiece = memo(function DraggablePiece({
  piece,
  size,
  amIAtTurn,
  onClick,
  boardStyle,
  isViewingHistory,
  gameStatus,
  myColor,
  gameMode,
  isConnected,
}: {
  piece: PieceType;
  size: number;
  amIAtTurn: boolean;
  onClick: (e: React.MouseEvent | React.TouchEvent) => void;
  boardStyle: string;
  isViewingHistory: boolean;
  gameStatus: string;
  myColor: "white" | "black" | null;
  gameMode: string;
  isConnected: boolean;
}) {
  const { attributes, listeners, setNodeRef, transform, isDragging } =
    useDraggable({
      id: piece.position,
      data: piece,
    });
  const isMyPiece = myColor ? piece.color === myColor : true;

  const canDrag =
    gameStatus === "playing" &&
    (gameMode === 'online'
      ? !isViewingHistory && isConnected
      : amIAtTurn && isMyPiece && (!isViewingHistory || gameMode === 'computer'));

  const style: React.CSSProperties = {
    fontSize: size,
    cursor: canDrag ? "grab" : "default",
    userSelect: "none",
    position: "absolute",
    inset: 0,
    display: "flex",
    alignItems: "center",
    justifyContent: "center",
    opacity: isDragging ? 0 : 1,
    transform: transform
      ? `translate(${transform.x}px, ${transform.y}px)`
      : "none",
    zIndex: 20,
    touchAction: "none",
  };

  return (
    <div
      ref={setNodeRef}
      {...(canDrag ? { ...attributes, ...listeners } : {})}
      style={style}
      onClick={(e) => {
        // Only stop propagation if we are dragging/active
        onClick(e);
      }}
    >
      <PieceRenderer
        type={piece.type}
        color={piece.color}
        size={size}
        boardStyle={boardStyle}
        className="pointer-events-none"
        pixels={(piece as any).pixels}
        image={(piece as any).image}
      />
    </div>
  );
});

const SquareTile = memo(function SquareTile({
  pos,
  isWhite,
  piece,
  sharedPieces,
  blockSize,
  selected,
  isMoveFrom,
  isMoveTo,
  onClick,
  onContextMenu,
  boardStyle,
  isViewingHistory,
  gameStatus,
  myColor,
  amIAtTurn,
  gameMode,
  redMarked,
  isConnected,
}: {
  pos: string;
  isWhite: boolean;
  piece?: PieceType;
  sharedPieces?: PieceType[];
  blockSize: number;
  selected: boolean;
  isMoveFrom: boolean;
  isMoveTo: boolean;
  onClick: (p: string) => void;
  onContextMenu: (p: string) => void;
  boardStyle: string;
  isViewingHistory: boolean;
  gameStatus: string;
  myColor: "white" | "black" | null;
  amIAtTurn: boolean;
  gameMode: string;
  redMarked: boolean;
  isConnected: boolean;
}) {
  const { setNodeRef } = useDroppable({ id: pos });
  const hasShared = sharedPieces && sharedPieces.length > 0;

  return (
    <div
      key={pos}
      ref={setNodeRef}
      className={`${isWhite ? "white-square" : "black-square"} ${isMoveFrom ? "move-from" : ""} ${isMoveTo ? "move-to" : ""} m-0 aspect-square relative flex items-center justify-center ${selected ? "ring-4 ring-inset ring-blue-500" : ""}`}
      style={{
        width: blockSize,
        height: blockSize,
      }}
      onClick={() => onClick(pos)}
      onContextMenu={(e) => {
        e.preventDefault();
        onContextMenu(pos);
      }}
    >
      {redMarked && (
        <div className="absolute inset-0 z-10 pointer-events-none bg-red-500/40 rounded-sm" />
      )}
      {/* Shared square indicator */}
      {hasShared && (
        <div className="absolute inset-0 z-5 pointer-events-none ring-2 ring-inset ring-purple-400/60 rounded-sm" />
      )}
      {piece && !hasShared && (
        <DraggablePiece
          piece={piece}
          size={piece.size as number}
          amIAtTurn={amIAtTurn}
          onClick={(e) => {
            e.stopPropagation();
            onClick(pos);
          }}
          boardStyle={boardStyle}
          isViewingHistory={isViewingHistory}
          gameStatus={gameStatus}
          myColor={myColor}
          gameMode={gameMode}
          isConnected={isConnected}
        />
      )}
      {/* Shared square: render both pieces scaled & offset */}
      {piece && hasShared && (
        <>
          {/* Primary piece — top-right */}
          <div className="absolute pointer-events-none" style={{ transform: 'translate(18%, -18%) scale(0.62)', transformOrigin: 'center' }}>
            <DraggablePiece
              piece={piece}
              size={piece.size as number}
              amIAtTurn={amIAtTurn}
              onClick={(e) => { e.stopPropagation(); onClick(pos); }}
              boardStyle={boardStyle}
              isViewingHistory={isViewingHistory}
              gameStatus={gameStatus}
              myColor={myColor}
              gameMode={gameMode}
              isConnected={isConnected}
            />
          </div>
          {/* Shared piece(s) — bottom-left */}
          {sharedPieces!.map((sp, i) => (
            <div key={sp.type + sp.color + i} className="absolute pointer-events-none" style={{ transform: 'translate(-18%, 18%) scale(0.62)', transformOrigin: 'center' }}>
              <PieceRenderer
                type={sp.type}
                color={sp.color}
                size={sp.size as number}
                boardStyle={boardStyle}
                className="pointer-events-none"
                pixels={(sp as any).pixels}
                image={(sp as any).image}
              />
            </div>
          ))}
        </>
      )}
    </div>
  );
});

const DEFAULT_FEN = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1";

export default function Board({
  initialRoomId,
  gameModeVar,
  mode,
  initialFen,
  initialColor,
}: {
  initialRoomId?: string;
  gameModeVar?: "online" | "computer" | "local";
  mode?: "create" | "join" | "computer";
  initialFen?: string | null;
  initialColor?: string | null;
}) {
  const t = useTranslations("Multiplayer");
  const router = useRouter();
  const params = useParams();
  const [boardPieces, setBoardPieces] = useState<PieceType[]>(() => {
    if (initialFen) return parseFen(initialFen);
    return pieces;
  });
  const pointerSensor = useSensor(PointerSensor, {
    activationConstraint: {
      distance: 0,
    },
  });
  const touchSensor = useSensor(TouchSensor, {
    activationConstraint: {
      delay: 0,
      tolerance: 0,
    },
  });
  const sensors = useSensors(pointerSensor, touchSensor);
  const socket = useSocket();
  const isConnected = useSocketConnection();
  const isRegistered = useSocketRegistered();

  const [boardStyle, setBoardStyle] = useState("v3");
  const [blockSize, setBlockSize] = useState(80);
  const [selectedPos, setSelectedPos] = useState<string | null>(null);
  const [gameStatus, setGameStatus] = useState<"waiting" | "playing" | "ended" | "">("");
  const [myColor, setMyColor] = useState<"white" | "black" | null>(() => {
    if (initialColor === "white") return "white";
    if (initialColor === "black") return "black";
    return null;
  });
  const [currentTurn, setCurrentTurn] = useState<'w' | 'b'>(() => {
    const parts = initialFen?.split(' ');
    if (parts && (parts[1] === 'w' || parts[1] === 'b')) return parts[1];
    return 'w';
  });
  const [redMarkedSquares, setRedMarkedSquares] = useState<Set<string>>(new Set());
  const [lastMoveFrom, setLastMoveFrom] = useState<string | null>(null);
  const [lastMoveTo, setLastMoveTo] = useState<string | null>(null);
  const [moveHistory, setMoveHistory] = useState<string[]>([]);
  const [historyFens, setHistoryFens] = useState<string[]>([]);
  const [historyMoves, setHistoryMoves] = useState<{ from: string; to: string }[]>([]);
  const [historyIndex, setHistoryIndex] = useState(-1);
  const [isViewingHistory, setIsViewingHistory] = useState(false);
  const [gameResult, setGameResult] = useState<'win' | 'loss' | 'draw' | null>(null);
  const [showToast, setShowToast] = useState(false);
  const [toastMessage, setToastMessage] = useState("");
  const [activePiece, setActivePiece] = useState<any>(null);
  const moveSentRef = useRef(false);
  const gameStatusRef = useRef<string>("");

  const [showPromotionDialog, setShowPromotionDialog] = useState(false);
  const [promotionMove, setPromotionMove] = useState<{ from: string; to: string; } | null>(null);

  const [chatMessages, setChatMessages] = useState<{ message: string; own: boolean }[]>([]);
  const [currentRoom, setCurrentRoom] = useState(initialRoomId || "");
  const currentRoomRef = useRef(currentRoom);
  currentRoomRef.current = currentRoom;
  const historyFensRef = useRef<string[]>([]);
  historyFensRef.current = historyFens;
  // History index the last own move was played from (set when moving after navigating back)
  const rewindSentRef = useRef<number | null>(null);
  const roomRequestedRef = useRef<string | null>(null);
  const [gameInfo, setGameInfo] = useState("");
  gameStatusRef.current = gameStatus;
  const [playerCount, setPlayerCount] = useState(0);
  const [gameMode, setGameMode] = useState<"online" | "computer" | "local">(gameModeVar || 'local');
  const [isSearching, setIsSearching] = useState(false);
  const { data: session, status: sessionStatus } = useSession();
  const [drawOffer, setDrawOffer] = useState<"pending" | "offered" | null>(null);
  const [rematchRequested, setRematchRequested] = useState(false);
  const [opponentRematchRequested, setOpponentRematchRequested] = useState(false);

  // Custom game data
  const [customData, setCustomDataState] = useState<any>(null);
  const customDataSigRef = useRef<string>("");
  // Ignore identical re-sends of the custom data (rejoin/reconnect/start events). Rebuilding the
  // board from identical data resets it and re-renders everything, even while a piece is dragged.
  const setCustomData = useCallback((d: any) => {
    let sig = "";
    try { sig = JSON.stringify(d); } catch { sig = ""; }
    if (sig && customDataSigRef.current === sig) return;
    customDataSigRef.current = sig;
    setCustomDataState(d);
  }, []);
  const [isCustomGame, setIsCustomGame] = useState(false);
  const [customBoard, setCustomBoard] = useState<BoardClass | null>(null);
  const boardColsRef = useRef(8);
  const boardRowsRef = useRef(8);
  const isCustomGameRef = useRef(false);
  const customBoardRef = useRef<BoardClass | null>(null);

  // --- Stockfish & Local Logic ---
  const [chess] = useState(() => new Chess());
  const [difficulty, setDifficulty] = useState(1200);

  // Initialize custom board from project data
  const initializeCustomBoard = useCallback((projectData: Project): BoardClass | null => {
    try {
      console.log('[Custom Board] Initializing from project data:', {
        cols: projectData.cols,
        rows: projectData.rows,
        piecesCount: Object.keys(projectData.placedPieces || {}).length,
        customPiecesCount: (projectData.customPieces || []).length
      });

      const gridType = projectData.gridType || 'square';
      const board = new BoardClass(
        undefined, // initialPieces - will set later
        projectData.activeSquares as EngSquare[], // activeSquares
        projectData.cols, // width
        projectData.rows, // height
        gridType // gridType
      );

      // Place pieces on the board
      const customPieceDefs = projectData.customPieces || [];
      const placedPieces = projectData.placedPieces || {};
      board.pieceDefinitions = customPieceDefs;

      let validPieces = 0;
      for (const [square, pieceData] of Object.entries(placedPieces)) {
        // Find custom piece definition if it exists
        const def = customPieceDefs.find((cp: any) => cp.name === pieceData.type) as any;
        // Handle both 'rules' (Piece.ts) and 'moves' (Firestore) naming conventions
        const rules = def ? (def.rules || def.moves || []) : [];
        const logic = def ? (def.logic || []) : [];

        const piece = EngPiece.create(
          `${square}_${pieceData.color}_${pieceData.type}`,
          pieceData.type as any,
          pieceData.color as 'white' | 'black',
          square as EngSquare,
          rules,
          logic,
          pieceData.type // name
        );
        if (piece) {
          board.setPiece(square as EngSquare, piece);
          validPieces++;
        }
      }
      console.log(`[Custom Board] Placed ${validPieces} pieces with custom logic`);

      console.log('[Custom Board] Board initialized successfully with width:', board.width, 'height:', board.height);
      return board;
    } catch (error) {
      console.error('[Custom Board] Failed to initialize:', error);
      return null;
    }
  }, []);

  // Effect to initialize custom board when customData changes
  useEffect(() => {
    console.log("Board Init Check:", { isCustomGame, hasCustomData: !!customData });
    isCustomGameRef.current = isCustomGame;
    if (customData && isCustomGame) {
      console.log('[Custom Board] customData received, initializing board');
      const board = initializeCustomBoard(customData);
      if (board) {
        setCustomBoard(board);
        customBoardRef.current = board;
      } else {
        console.error('[Custom Board] Initialization returned null');
      }
    }
  }, [customData, isCustomGame, initializeCustomBoard]);

  const updateBoardState = useCallback((fen: string) => {
    const newPieces = parseFen(fen);
    setBoardPieces(newPieces);
    const parts = fen.split(' ');
    if (parts[1]) setCurrentTurn(parts[1] as 'w' | 'b');

    // Sink with local engine (use ref to avoid stale closure)
    if (!isCustomGameRef.current) {
      try {
        if (chess.fen() !== fen) {
          chess.load(fen);
        }
      } catch (e) { }
    }
  }, [chess]);

  // Clears everything that belongs to one game, so the next game (rematch, next game, new room)
  // never shows the old moves, result, chat or pending requests.
  const resetGameState = useCallback(() => {
    if (!isCustomGameRef.current) {
      chess.reset();
      updateBoardState(START_FEN);
    }
    setCurrentTurn('w');
    setMoveHistory([]);
    setHistoryFens([]);
    historyFensRef.current = [];
    setHistoryMoves([]);
    setHistoryIndex(-1);
    setIsViewingHistory(false);
    setLastMoveFrom(null);
    setLastMoveTo(null);
    setSelectedPos(null);
    setRedMarkedSquares(new Set());
    setShowPromotionDialog(false);
    setPromotionMove(null);
    setGameResult(null);
    setGameInfo("");
    setDrawOffer(null);
    setRematchRequested(false);
    setOpponentRematchRequested(false);
    setChatMessages([]);
    moveSentRef.current = false;
    rewindSentRef.current = null;
  }, [chess, updateBoardState]);

  const startComputerGame = useCallback((elo = 1200, forceNew = false) => {
    // Prevent only if we are already playing AND NOT forcing new
    if (!forceNew && gameMode === 'computer' && gameStatus === 'playing' && myColor === 'white') return;

    let pId = localStorage.getItem("chess_player_id");
    if (!pId) {
      pId = Math.random().toString(36).substring(2, 15);
      localStorage.setItem("chess_player_id", pId);
    }

    const compRoomId = `COMPUTER-${pId}`;

    setGameMode("computer");
    setGameStatus("playing");
    setMyColor("white"); // FORCE WHITE for computer games
    resetGameState();
    setDifficulty(elo);
    setCurrentRoom(compRoomId);
    setPlayerCount(2);

    // Join the computer game room on the server
    if (socket) {
      socket.emit("join_room", { roomId: compRoomId, isComputer: true, pId, forceNew });
    }
  }, [chess, resetGameState, gameMode, gameStatus, myColor, socket]);

  // Stockfish move callback - The server's 'move' event already applies the move,
  // so we just use this for error handling and notifications
  const onBestMove = useCallback((move: string) => {
    // The move is already being applied via the server's 'move' event
    // This callback is just for acknowledgment
    console.log("[Stockfish] Move acknowledged:", move);
  }, []);

  const { requestMove, isReady, error: stockfishError } = useStockfish(currentRoom, difficulty, onBestMove);

  useEffect(() => {
    if (stockfishError) {
      setToastMessage(stockfishError);
      setShowToast(true);
    }
  }, [stockfishError]);

  useEffect(() => {
    if (gameMode === 'computer' && isReady && gameStatus === 'playing') {
      const isComputerTurn = chess.turn() !== (myColor === 'white' ? 'w' : 'b');
      if (isComputerTurn) {
        requestMove(chess.fen());
      }
    }
  }, [isReady, currentTurn, gameMode, gameStatus, myColor, chess, requestMove]);

  useEffect(() => {
    // Auto-start computer game if mode is computer and status is empty/waiting
    if (gameMode === 'computer' && (gameStatus === "" || gameStatus === "waiting")) {
      let elo = 1200;
      if (currentRoom && currentRoom.startsWith("computer-")) {
        const parts = currentRoom.split("-");
        if (parts[1]) elo = parseInt(parts[1]) || 1200;
      }
      startComputerGame(elo);
    } else if (initialRoomId && gameStatus === "" && gameMode !== 'computer') {
      setGameStatus("waiting");
    }
  }, [initialRoomId, gameStatus, gameMode, currentRoom, startComputerGame]);

  useEffect(() => {
    console.log('[STATE] gameStatus:', gameStatus, 'gameMode:', gameMode, 'myColor:', myColor, 'currentTurn:', currentTurn);
  }, [gameStatus, gameMode, myColor, currentTurn]);

  useEffect(() => {
    if (!socket || (gameMode !== "online" && gameMode !== "computer")) return;

    const onMove = (data: any) => {
      const isOwnEcho = moveSentRef.current;
      moveSentRef.current = false;

      // A move played after navigating back in the history replaces everything after that point.
      const prevFens = historyFensRef.current;
      const rewindTo = data.san && data.fen
        ? findRewindIndex(prevFens, { from: data.from, to: data.to, promotion: data.promotion }, data.fen,
          typeof data.historyIndex === "number" ? data.historyIndex : (isOwnEcho ? rewindSentRef.current : null))
        : prevFens.length - 1;
      rewindSentRef.current = null;
      const keep = rewindTo + 1;

      if (data.fen) {
        updateBoardState(data.fen);
        const nextFens = [...truncateHistory(prevFens, keep), data.fen];
        historyFensRef.current = nextFens;
        setHistoryFens(nextFens);
      }
      if (data.turn) {
        setCurrentTurn(data.turn as 'w' | 'b');
      }

      setLastMoveFrom(data.from);
      setLastMoveTo(data.to);

      if (data.san) {
        setMoveHistory(prev => {
          const next = [...truncateHistory(prev, keep), data.san];
          setHistoryIndex(next.length - 1);
          return next;
        });
        setHistoryMoves(prev => [...truncateHistory(prev, keep), { from: data.from, to: data.to, san: data.san }]);
      }
      if (data.gameStatus) setGameStatus(data.gameStatus);
      setIsViewingHistory(false);

      if (!isOwnEcho) {
        new Audio("/sounds/move-self.mp3").play().catch(() => { });
      }

      const currentCustomBoard = customBoardRef.current;
      const currentIsCustom = isCustomGameRef.current;
      if ((currentIsCustom || data.isCustom) && currentCustomBoard) {
        try {
          currentCustomBoard.movePiece(data.from as any, data.to as any, data.promotion);
          const cloned = currentCustomBoard.clone();
          setCustomBoard(cloned);
          customBoardRef.current = cloned;
        } catch (e) {
          console.error("Failed to update custom board on move:", e);
        }
      }
    };

    const onGameStateInit = (data: any) => {
      console.log('[Game State Init]', data);

      // Rematch / next game: a different room starts a fresh game
      if (data.roomId && currentRoomRef.current && data.roomId !== currentRoomRef.current) {
        resetGameState();
      }

      // Handle custom game data
      if (data.customData) {
        console.log('[Custom Game] Loading custom data:', data.customData);
        setCustomData(data.customData);
        setIsCustomGame(true);
      }
      if (data.isCustom) {
        setIsCustomGame(true);
      }

      if (data.fen && !data.customData && !data.isCustom) {
        updateBoardState(data.fen);
      }

      if (data.color !== undefined) {
        const mappedColor = data.color === "white" ? "white" : (data.color === "black" ? "black" : null);
        setMyColor(mappedColor);
      }

      const newStatus = data.status || data.gameStatus;
      if (newStatus) {
        gameStatusRef.current = newStatus;
        setGameStatus(newStatus);
        if (newStatus === "playing") { setPlayerCount(2); setIsSearching(false); }
        else if (newStatus === "waiting") { setPlayerCount(1); }
      }

      // A finished game that is shown again (reload, tab came back): show how it ended
      if (newStatus === "ended" && data.result !== undefined && data.result !== null) {
        setGameResult(outcomeForSide(data.result, data.color)); // a spectator gets none
        setGameInfo(prev => prev || t("gameEnded"));
      } else if (newStatus === "playing" || newStatus === "waiting") {
        setGameResult(null);
      }

      if (data.roomId) {
        setCurrentRoom(data.roomId);
      }

      if (data.history) {
        setMoveHistory(data.history);
        setHistoryIndex(data.history.length - 1);

        try {
          const tempChess = new Chess(DEFAULT_FEN);
          const fens: string[] = [];
          const moves: { from: string; to: string; san: string }[] = [];

          for (const san of data.history) {
            try {
              const move = tempChess.move(san);
              if (move) {
                fens.push(tempChess.fen());
                moves.push({ from: move.from, to: move.to, san: move.san });
              }
            } catch (e) {
              console.warn("[History] Skipping invalid move entry:", san, e);
            }
          }

          setHistoryFens(fens);
          setHistoryMoves(moves);
        } catch (err) {
          console.error("Error reconstructing history:", err);
        }
      }

      if (data.chatMessages) {
        setChatMessages(data.chatMessages.map((m: any) => ({ message: filterMessage(m.message), own: isOwnPlayerId(m.playerId) })));
      }
    };

    const h_match_found = (data: any) => {
      setIsSearching(false);
      onGameStateInit(data);
      setGameStatus("playing");
      setPlayerCount(2);
    };
    const h_start_game = (data: any) => {
      onGameStateInit(data);
      setGameStatus("playing");
      setPlayerCount(2);
    };
    const h_rejoin_game = (data: any) => {
      onGameStateInit(data);
    };
    const h_room_created = (data: any) => {
      console.log('[Room Created]', data);
      setCurrentRoom(data.roomId);
      setMyColor(data.color || "white");
      // The page re-sends create_room after a reload (the URL still says "create"): the server
      // then answers room_created for a room that is already running, which stays as it is
      if (gameStatusRef.current !== "playing" && gameStatusRef.current !== "ended") {
        setGameStatus("waiting");
        setPlayerCount(1);
      }

      if (data.customData) {
        console.log('[Custom Game] Room created with custom data');
        setCustomData(data.customData);
        setIsCustomGame(true);
      }
      if (data.isCustom) {
        setIsCustomGame(true);
      }
    };
    const h_joined_room = (data: any) => {
      console.log('[Joined Room]', data);
      setCurrentRoom(data.roomId);

      const isComputer = data.roomId.startsWith("COMPUTER-");
      setMyColor(data.color || (isComputer ? "white" : "black"));

      // For computer games, we move directly to playing
      if (isComputer) {
        setGameStatus("playing");
      } else {
        setGameStatus("waiting");
      }
      setPlayerCount(2);

      if (data.customData) {
        console.log('[Custom Game] Joined room with custom data');
        setCustomData(data.customData);
        setIsCustomGame(true);
      }
      if (data.isCustom) {
        setIsCustomGame(true);
      }
    };
    const h_game_ended = (data: any) => {
      if (data.result === "0") setGameResult("draw");
      else {
        setMyColor(curr => {
          // A spectator has no side: no win/loss banner, the reason line says how it ended
          setGameResult(outcomeForSide(data.result, curr));
          return curr;
        });
      }
      setGameInfo(data.reason || t("gameEnded"));
      setDrawOffer(null);
      setTimeout(() => {
        setGameStatus("ended");
      }, 2000);
    };
    const h_opp_disconnected = () => {
      setGameInfo(t("opponentDisconnected"));
      setPlayerCount(1);
      setDrawOffer(null);
    };
    const h_error = (data: any) => {
      setGameInfo(`${t("error")}${data.message}`);
      setToastMessage(`${t("error")}${data.message}`);
      setShowToast(true);
      moveSentRef.current = false;
      // The room could not be made or entered: do not keep waiting for an opponent in it
      if (["room_exists", "server_full", "rate_limited", "invalid_setup", "room_full"].includes(data?.code)) {
        setGameStatus(s => (s === "waiting" ? "ended" : s));
      }
    };
    const h_room_not_found = (data: any) => {
      setGameInfo(`${t("reasons.room_not_found")}`);
      setToastMessage(`${t("reasons.room_not_found")}`);
      setShowToast(true);
      setGameStatus("ended");
    };
    const h_room_full = () => {
      setToastMessage(t("roomFull"));
      setShowToast(true);
      setGameStatus("ended");
    };
    const h_receive_fen = (d: any) => { if (d?.board_fen) updateBoardState(d.board_fen); };
    const h_promotion_needed = (d: any) => {
      setPromotionMove({ from: d.from, to: d.to });
      setShowPromotionDialog(true);
    };
    const h_promotion_done = () => {
      setShowPromotionDialog(false);
      setPromotionMove(null);
    };
    const h_draw_offered = () => {
      setDrawOffer("pending");
      setToastMessage(t("drawOfferReceived"));
      setShowToast(true);
    };
    const h_draw_declined = () => {
      setDrawOffer(null);
      setToastMessage(t("drawOfferDeclined"));
      setShowToast(true);
    };
    const h_draw_accepted = () => {
      setDrawOffer(null);
      setGameStatus("ended");
      setGameResult("draw");
      setGameInfo(t("drawAccepted"));
      setToastMessage(t("drawAccepted"));
      setShowToast(true);
    };
    const h_rematch_requested = () => {
      setOpponentRematchRequested(true);
      setToastMessage(t("opponentWantsRematch"));
      setShowToast(true);
    };
    const h_rematch_accepted = (data: any) => {
      router.push(`/${params.locale}/game/${data.newRoomId}`);
    };
    const h_quick_search_started = () => {
      setIsSearching(true);
      setGameStatus("waiting");
    };

    const handlers: [string, (...args: any[]) => void][] = [
        ["move", onMove],
        ["match_found", h_match_found],
        ["start_game", h_start_game],
        ["rejoin_game", h_rejoin_game],
        ["room_created", h_room_created],
        ["joined_room", h_joined_room],
        ["game_ended", h_game_ended],
        ["opp_disconnected", h_opp_disconnected],
        ["error", h_error],
        ["room_not_found", h_room_not_found],
        ["room_full", h_room_full],
        ["receive_fen", h_receive_fen],
        ["promotion_needed", h_promotion_needed],
        ["promotion_done", h_promotion_done],
        ["draw_offered", h_draw_offered],
        ["draw_declined", h_draw_declined],
        ["draw_accepted", h_draw_accepted],
        ["rematch_requested", h_rematch_requested],
        ["rematch_accepted", h_rematch_accepted],
        ["quick_search_started", h_quick_search_started],
    ];
    handlers.forEach(([ev, fn]) => socket.on(ev, fn));

    return () => {
      handlers.forEach(([ev, fn]) => socket.off(ev, fn));
    };
  }, [socket, gameMode, updateBoardState, resetGameState, t]);

  // Navigating to another room (rematch) keeps this component mounted: start from a clean game.
  useEffect(() => {
    if (!initialRoomId || gameMode === 'computer') return;
    if (currentRoomRef.current === initialRoomId) return;
    resetGameState();
    setCurrentRoom(initialRoomId);
    setGameStatus("waiting");
    setPlayerCount(1);
  }, [initialRoomId, gameMode, resetGameState]);

  useEffect(() => {
    if (!socket) return;

    const isComputerMode = gameModeVar === 'computer' || gameMode === 'computer';

    // Emit register_player on connect (initial mount AND reconnection).
    // The server handles rejoin via getPlayerRoom, so this is sufficient.
    const registerPlayer = () => {
      let pId = localStorage.getItem("chess_player_id");
      if (!pId && session?.user?.id) {
        pId = session.user.id;
        localStorage.setItem("chess_player_id", pId);
      }
      if (!pId) {
        pId = Math.random().toString(36).substring(2, 15);
        localStorage.setItem("chess_player_id", pId);
      }
      socket.emit("register_player", { playerId: pId });

      if (isComputerMode) {
        setMyColor("white");
      }
    };

    registerPlayer();
    socket.on("connect", registerPlayer);

    // Emit create_room or join_room ONLY on initial mount, NOT on reconnect.
    // Reconnection is handled by register_player → server getPlayerRoom → rejoin_game.
    // The effect also reruns when the login loads; the ref makes sure it is requested once per room.
    // Only once the server knows who this is: a create_room or join_room that gets there first
    // would be answered for an anonymous player (a reloaded creator was told "room already exists").
    if (initialRoomId && !isComputerMode && isRegistered && roomRequestedRef.current !== initialRoomId) {
      roomRequestedRef.current = initialRoomId;
      if (mode === 'create') {
        socket.emit("create_room", { roomId: initialRoomId });
      } else {
        let pId = localStorage.getItem("chess_player_id") || session?.user?.id || Math.random().toString(36).substring(2, 15);
        socket.emit("join_room", { roomId: initialRoomId, pId });
      }
    }

    return () => { socket.off("connect", registerPlayer); };
  }, [session?.user?.id, sessionStatus, socket, initialRoomId, gameMode, gameModeVar, isRegistered]);

  const handleRematchRequest = useCallback(() => {
    if (socket) {
      socket.emit("request_rematch");
      setRematchRequested(true);
    }
  }, [socket]);

  const handleNextGame = useCallback(() => {
    if (gameMode === 'computer') {
      startComputerGame(difficulty, true);
    } else if (socket) {
      socket.emit("find_next_game");
      // Status is handled by quick_search_started event
    }
  }, [socket, gameMode, startComputerGame, difficulty]);

  const boardContainerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!boardContainerRef.current) return;

    const resizeObserver = new ResizeObserver((entries) => {
      for (const entry of entries) {
        const { width, height } = entry.contentRect;
        // Responsive padding: smaller on small screens to maximize board size
        const padding = width < 600 ? 32 : 96;
        const availW = width - padding;
        const availH = height - padding;

        // Ensure non-negative
        const minDim = Math.max(0, Math.min(availW, availH));
        // Use the larger of boardCols/boardRows for square sizing
        const maxBoardDim = Math.max(boardColsRef.current, boardRowsRef.current);
        const calculated = Math.floor(minDim / maxBoardDim);

        // Clamp between 20 and 120px per square
        setBlockSize(Math.max(Math.min(calculated, 120), 20));
      }
    });

    resizeObserver.observe(boardContainerRef.current);
    return () => resizeObserver.disconnect();
  }, [gameStatus, isSearching, customBoard]); // Re-run when layout changes or custom board initializes


  const { displayPieces, sharedPiecesMap } = useMemo(() => {
    if (isCustomGame && customBoard) {
      const squares = customBoard.getSquares();
      const pieces: PieceType[] = [];
      const customPieces = customData?.customPieces || [];

      const toPieceType = (p: any, pos: string): PieceType => {
        const cp = customPieces.find((c: any) => c.name === p.type);
        let pixels, image;
        if (cp) {
          pixels = p.color === 'white' ? cp.pixelsWhite : cp.pixelsBlack;
          image = p.color === 'white' ? cp.imageWhite : cp.imageBlack;
        }
        return {
          type: p.type,
          color: p.color,
          position: pos,
          size: 80,
          ...(pixels ? { pixels } : {}),
          ...(image ? { image } : {})
        } as any;
      };

      for (const [pos, p] of Object.entries(squares)) {
        if (p) pieces.push(toPieceType(p, pos));
      }

      // Build shared pieces map for rendering
      const shared = customBoard.getAllSharedPieces();
      const sharedMap: Record<string, PieceType[]> = {};
      for (const [pos, list] of Object.entries(shared)) {
        sharedMap[pos] = list.map(p => toPieceType(p, pos));
      }

      return { displayPieces: pieces, sharedPiecesMap: sharedMap };
    }

    const activeFEN = isViewingHistory && historyIndex >= 0 ? historyFens[historyIndex] : (isViewingHistory && historyIndex === -1 ? DEFAULT_FEN : null);
    return { displayPieces: activeFEN ? parseFen(activeFEN) : boardPieces, sharedPiecesMap: {} };
  }, [isViewingHistory, historyIndex, historyFens, boardPieces, isCustomGame, customBoard, customData]);

  const activeTurn = useMemo(() => {
    const activeFEN = isViewingHistory && historyIndex >= 0 ? historyFens[historyIndex] : (isViewingHistory && historyIndex === -1 ? DEFAULT_FEN : null);
    return activeFEN ? (activeFEN.split(' ')[1] as 'w' | 'b') : currentTurn;
  }, [isViewingHistory, historyIndex, historyFens, currentTurn]);

  const getPieceAt = useCallback((pos: string) => displayPieces.find(p => p.position === pos), [displayPieces]);

  // A promotion dialog is only offered for a pawn move that is really legal in the shown position.
  // Custom boards have their own rules (the server decides), so they are not checked here.
  const canPromote = (from: string, to: string) => {
    if (isCustomGame || customBoard) return true;
    const fen = isViewingHistory ? (historyIndex >= 0 ? historyFens[historyIndex] : START_FEN) : chess.fen();
    return !!fen && isLegalPromotion(fen, from, to);
  };

  const executePromotion = (type: string) => {
    if (!promotionMove) return;
    const promoMap: any = { 'Queen': 'q', 'Rook': 'r', 'Bishop': 'b', 'Knight': 'n' };
    const code = promoMap[type] || type.toLowerCase();

    if (gameMode === "online") {
      if (socket) {
        moveSentRef.current = true;
        const promoData: any = { from: promotionMove.from, to: promotionMove.to, promotion: code };
        if (isViewingHistory && historyIndex >= -1) {
          promoData.historyIndex = historyIndex;
          rewindSentRef.current = historyIndex;
        }
        socket.emit("move", promoData);
      }
    } else if (gameMode === "computer") {
      const mover = boardPieces.find(p => p.position === promotionMove.from);
      if (mover) {
        try {
          chess.move({ from: promotionMove.from, to: promotionMove.to, promotion: code });
        } catch (e) {
          // Not a legal move: leave the board as it is
          setShowPromotionDialog(false); setPromotionMove(null); setSelectedPos(null);
          return;
        }

        const newPieces = boardPieces
          .filter(p => p.position !== promotionMove.to && p.position !== promotionMove.from)
          .map(p => ({ ...p }));

        const promoTypeMap: any = { 'q': 'Queen', 'r': 'Rook', 'b': 'Bishop', 'n': 'Knight' };
        newPieces.push({
          ...mover,
          position: promotionMove.to,
          type: promoTypeMap[code] || 'Queen'
        } as PieceType);

        setBoardPieces(newPieces);
        setLastMoveFrom(promotionMove.from);
        setLastMoveTo(promotionMove.to);
        setCurrentTurn(prev => prev === 'w' ? 'b' : 'w');
        new Audio("/sounds/move-self.mp3").play().catch(() => { });
      }

      if (socket) {
        const promoData: any = { from: promotionMove.from, to: promotionMove.to, promotion: code };
        if (isViewingHistory && historyIndex >= -1) {
          promoData.historyIndex = historyIndex;
          rewindSentRef.current = historyIndex;
        }
        socket.emit("move", promoData);
      }
    } else {
      executeMove(promotionMove.from, promotionMove.to, code);
    }
    setShowPromotionDialog(false); setPromotionMove(null);
  };

  const executeMove = (from: string, to: string, promotion?: string) => {
    if (gameMode === "online") {
      if (socket) {
        moveSentRef.current = true;
        const moveData: any = { from, to, promotion };
        if (isViewingHistory && historyIndex >= -1) {
          moveData.historyIndex = historyIndex;
          rewindSentRef.current = historyIndex;
        }
        socket.emit("move", moveData);
      }
      setSelectedPos(null);
      if (isViewingHistory) setIsViewingHistory(false);
      return true;
    }

    if (gameMode === "computer") {
      const mover = boardPieces.find(p => p.position === from);
      const liveFenBefore = chess.fen();
      if (mover) {
        if (isCustomGame && customBoard) {
          try {
            customBoard.movePiece(from as any, to as any, promotion);
            const cloned = customBoard.clone();
            setCustomBoard(cloned);
            customBoardRef.current = cloned;
            new Audio("/sounds/move-self.mp3").play().catch(() => { });
          } catch (e) {
            console.error("Optimistic custom board update failed", e);
          }
        } else if (isViewingHistory && historyIndex >= -1) {
          let fenToLoad = historyIndex >= 0 ? historyFens[historyIndex] : DEFAULT_FEN;
          try { chess.load(fenToLoad); } catch (e) { }
        }

        if (!isCustomGame) {
          // An illegal move must not reach the board or the server: put the piece back
          try { chess.move({ from, to, promotion: promotion || 'q' }); } catch (e) {
            if (isViewingHistory) { try { chess.load(liveFenBefore); } catch (e2) { } }
            setSelectedPos(null);
            return false;
          }
        }

        const newPieces = boardPieces
          .filter(p => p.position !== to && p.position !== from)
          .map(p => ({ ...p }));
        newPieces.push({ ...mover, position: to } as PieceType);

        setBoardPieces(newPieces);
        setLastMoveFrom(from);
        setLastMoveTo(to);
        setCurrentTurn(prev => prev === 'w' ? 'b' : 'w');
        new Audio("/sounds/move-self.mp3").play().catch(() => { });
      }

      if (socket) {
        const moveData: any = { from, to, promotion };
        if (isViewingHistory && historyIndex >= -1) {
          moveData.historyIndex = historyIndex;
          rewindSentRef.current = historyIndex;
        }
        socket.emit("move", moveData);
      }

      if (isViewingHistory) setIsViewingHistory(false);
      return true;
    }

    // 2. Handle local updates for Local mode only
    if (gameMode === 'local') {
      try {
        if (isViewingHistory) {
          const fenToLoad = historyIndex >= 0 ? historyFens[historyIndex] : DEFAULT_FEN;
          chess.load(fenToLoad);

          const moveResult = chess.move({ from, to, promotion: promotion || 'q' });
          if (moveResult) {
            const newFen = chess.fen();
            updateBoardState(newFen);
            new Audio("/sounds/move-self.mp3").play().catch(() => { });
            const san = moveResult.san;

            const sliceIndex = historyIndex + 1;

            setMoveHistory(prev => [...prev.slice(0, sliceIndex), san]);
            setHistoryFens(prev => [...prev.slice(0, sliceIndex), newFen]);
            setHistoryMoves(prev => [...prev.slice(0, sliceIndex), { from, to, san }]);

            setHistoryIndex(sliceIndex);
            setIsViewingHistory(false);
            setLastMoveFrom(from);
            setLastMoveTo(to);
            setSelectedPos(null);

            if (chess.isGameOver()) {
              if (chess.isCheckmate()) {
                setGameResult(chess.turn() === myColor?.charAt(0) ? 'loss' : 'win');
                setGameInfo(t("checkmate"));
              } else {
                setGameResult('draw');
                setGameInfo(t("draw"));
              }
              setTimeout(() => setGameStatus("ended"), 2000);
            }
            return true;
          }
          // If move failed, reload live state to be safe, though activeFEN handles view
          // But since we failed, we might want to revert chess instance?
          // Ideally we just return false.
          return false;
        }

        // Standard execution for Local mode
        const moveResult = chess.move({ from, to, promotion: promotion || 'q' });
        if (moveResult) {
          const newFen = chess.fen();
          updateBoardState(newFen);
          new Audio("/sounds/move-self.mp3").play().catch(() => { });

          const san = moveResult.san;
          setMoveHistory(prev => {
            const next = [...prev, san];
            setHistoryIndex(next.length - 1);
            return next;
          });
          setHistoryFens(prev => [...prev, newFen]);
          setHistoryMoves(prev => [...prev, { from, to, san }]);

          if (chess.isGameOver()) {
            if (chess.isCheckmate()) {
              setGameResult(chess.turn() === myColor?.charAt(0) ? 'loss' : 'win');
              setGameInfo(t("checkmate"));
            } else {
              setGameResult('draw');
              setGameInfo(t("draw"));
            }
            setTimeout(() => setGameStatus("ended"), 2000);
          }
          setIsViewingHistory(false);
          setLastMoveFrom(from); setLastMoveTo(to); setSelectedPos(null);
          return true;
        }
      } catch (e) { return false; }
    }
    return false;
  };

  const handleDragStart = (e: DragStartEvent) => {
    const id = e.active.id as string;
    // Remember the piece itself: if the board is rebuilt mid-drag (e.g. the server re-sends the
    // custom game data), the overlay must not go blank while the original is hidden.
    setActivePiece((e.active.data.current as PieceType | undefined) ?? getPieceAt(id) ?? null);
    setSelectedPos(id);
  };
  const handleDragCancel = () => { setActivePiece(null); };
  const handleDragEnd = (e: DragEndEvent) => {
    setActivePiece(null);
    const { active, over } = e;
    if (over && active.id !== over.id) {
      const from = active.id as string, to = over.id as string;
      console.log('[DRAG] handleDragEnd fired', { from, to, gameStatus, gameMode, isViewingHistory, myColor });
      const p = getPieceAt(from);
      const toRank = parseInt(to.match(/\d+/)?.[0] || "0", 10);
      const curBoardHeight = customBoard ? customBoard.height : 8;
      if (p?.type === 'Pawn' && (toRank === curBoardHeight || toRank === 1)) {
        if (canPromote(from, to)) { setPromotionMove({ from, to }); setShowPromotionDialog(true); }
        else setSelectedPos(null);
      } else executeMove(from, to);
    }
  };

  const handlePieceSelect = useCallback((pos: string) => {
    setRedMarkedSquares(new Set()); // Clear red highlights on any left-click
    if (gameStatus !== "playing") return;
    if (isViewingHistory && gameMode !== 'computer') return;

    // Determine the relevant pieces and turn based on history view or live view
    const effectivePieces = displayPieces;
    const effectiveTurn = activeTurn;

    // Helper to get piece from the effective set
    const getEffectivePieceAt = (pPos: string) => effectivePieces.find(p => p.position === pPos);

    // A selection whose piece has gone (it moved, was captured, or the opponent moved) counts as none
    const activeSelection = selectedPos && getEffectivePieceAt(selectedPos) ? selectedPos : null;
    if (!activeSelection) {
      const p = getEffectivePieceAt(pos);
      if (gameMode === 'online') {
        if (p) setSelectedPos(pos);
      } else {
        if (p && (p.color === 'white' ? 'w' : 'b') === effectiveTurn) {
          if (!myColor || p.color === myColor) setSelectedPos(pos);
        }
      }
    } else {
      if (activeSelection === pos) setSelectedPos(null);
      else {
        const p = getEffectivePieceAt(activeSelection)!;
        const toRank = parseInt(pos.match(/\d+/)?.[0] || "0", 10);
        const curBoardHeight = customBoard ? customBoard.height : 8;
        if (p.type === 'Pawn' && (toRank === curBoardHeight || toRank === 1)) {
          if (canPromote(activeSelection, pos)) { setPromotionMove({ from: activeSelection, to: pos }); setShowPromotionDialog(true); }
          else {
            const target = getEffectivePieceAt(pos);
            setSelectedPos(target && target.color === p.color ? pos : null);
          }
        } else if (gameMode === 'online') {
          const target = getEffectivePieceAt(pos);
          // Standard chess: another piece of mine is a new selection, not a (rejected) capture
          if (!isCustomGame && !customBoard && target && target.color === p.color) setSelectedPos(pos);
          else executeMove(activeSelection, pos);
        } else {
          const target = getEffectivePieceAt(pos);
          if (target && target.color === p.color) setSelectedPos(pos);
          else executeMove(activeSelection, pos);
        }
      }
    }
  }, [gameStatus, isViewingHistory, selectedPos, displayPieces, activeTurn, myColor, executeMove, gameMode, historyIndex, historyFens]);

  const navigateHistory = (dir: "prev" | "next" | "start" | "end") => {
    if (moveHistory.length === 0) return;

    let idx = historyIndex;
    if (dir === "start") idx = -1;
    else if (dir === "prev") idx = Math.max(-1, historyIndex - 1);
    else if (dir === "next") idx = Math.min(moveHistory.length - 1, historyIndex + 1);
    else if (dir === "end") idx = moveHistory.length - 1;

    if (idx === moveHistory.length - 1) {
      setIsViewingHistory(false);
    } else {
      setIsViewingHistory(true);
    }
    setHistoryIndex(idx);
  };

  const exitHistoryView = () => { setIsViewingHistory(false); setHistoryIndex(moveHistory.length - 1); };

  const onMoveClick = (index: number) => {
    if (index === moveHistory.length - 1) {
      setIsViewingHistory(false);
    } else {
      setIsViewingHistory(true);
    }
    setHistoryIndex(index);
  };


  const handleResign = () => {
    if (gameMode === 'computer' || gameMode === 'local') {
      setGameResult('loss');
      setGameInfo(t("youLost"));
      setGameStatus("ended");
    } else {
      if (socket) socket.emit("resign");
    }
  };

  const handleDeclineDraw = () => { if (socket && drawOffer === "pending") { socket.emit("decline_draw"); setDrawOffer(null); setToastMessage(t("drawOfferDeclinedByYou")); setShowToast(true); } };
  const handleAcceptDraw = () => { if (socket && drawOffer === "pending") { socket.emit("accept_draw"); setDrawOffer(null); } };

  const handleContextMenu = useCallback((p: string) => {
    setRedMarkedSquares(prev => {
      const n = new Set(prev);
      if (n.has(p)) n.delete(p);
      else n.add(p);
      return n;
    });
  }, []);

  const isOwnPlayerId = (id?: string) => !!id && id === localStorage.getItem("chess_player_id");

  const filterMessage = (message: string) => {
    return filter.clean(message);
  };

  const handleSendMessage = (message: string) => {
    if (filter.check(message)) {
      setToastMessage("Oh no, you can't say that word because it's a bad word.");
      setShowToast(true);
      return;
    }
    if (socket) {
      socket.emit("chat_message", { message });
    }
  };

  useEffect(() => {
    if (!socket) return;
    const onChat = (data: any) => setChatMessages(p => [...p, { message: filterMessage(data.message), own: isOwnPlayerId(data.playerId) }]);
    const onSearchStarted = () => setIsSearching(true);
    const onSearchCancelled = () => setIsSearching(false);

    socket.on("chat_message", onChat);
    socket.on("quick_search_started", onSearchStarted);
    socket.on("search_cancelled", onSearchCancelled);
    return () => {
      socket.off("chat_message", onChat);
      socket.off("quick_search_started", onSearchStarted);
      socket.off("search_cancelled", onSearchCancelled);
    };
  }, [socket]);

  // Navigating away inside the app leaves the server room. Reloads and tab closes
  // never run effect cleanups, so rejoin-after-refresh keeps working.
  const leaveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => {
    if (!socket) return;
    if (leaveTimerRef.current) clearTimeout(leaveTimerRef.current);
    return () => {
      // Deferred so React StrictMode's dev-only remount can cancel it.
      leaveTimerRef.current = setTimeout(() => {
        if (currentRoomRef.current) socket.emit("leave_room", { roomId: currentRoomRef.current });
      }, 100);
    };
  }, [socket]);

  // Calculate board dimensions based on custom board or default 8x8
  const boardCols = customBoard ? customBoard.width : 8;
  const boardRows = customBoard ? customBoard.height : 8;
  boardColsRef.current = boardCols;
  boardRowsRef.current = boardRows;
  const gridColsClass = customBoard ? `` : 'grid-cols-8'; // Use inline style for custom

  const boardContent = [];
  // Calculate ranges based on board dimensions
  const rRange = myColor === "black"
    ? Array.from({ length: boardRows }, (_, i) => boardRows - 1 - i)
    : Array.from({ length: boardRows }, (_, i) => i);
  const cRange = myColor === "black"
    ? Array.from({ length: boardCols }, (_, i) => boardCols - 1 - i)
    : Array.from({ length: boardCols }, (_, i) => i);
  const files = Array.from({ length: boardCols }, (_, i) => String.fromCharCode('a'.charCodeAt(0) + i));

  const historyMove = isViewingHistory && historyIndex >= 0 ? historyMoves[historyIndex] : null;

  for (const i of rRange) {
    for (const a of cRange) {
      const pos = `${files[a]}${boardRows - i}`;
      const isWhiteSq = (i + a) % 2 === 0;
      const piece = displayPieces.find(p => p.position === pos);
      const pieceSize = piece ? blockSize * getGamePieceScale(piece.type) : 0;

      const isMoveFrom = isViewingHistory ? historyMove?.from === pos : lastMoveFrom === pos;
      const isMoveTo = isViewingHistory ? historyMove?.to === pos : lastMoveTo === pos;

      const amIAtTurn = gameStatus === "playing" && (
        (!isViewingHistory && (gameMode === 'online' || (myColor ? currentTurn === (myColor === "white" ? "w" : "b") : gameMode === 'local'))) ||
        (isViewingHistory && gameMode === 'computer' && (myColor ? activeTurn === (myColor === "white" ? "w" : "b") : false))
      );

      const sharedHere = sharedPiecesMap[pos]?.map(sp => ({ ...sp, size: blockSize * getGamePieceScale(sp.type) }));
      boardContent.push(
        <SquareTile
          key={pos} pos={pos} isWhite={isWhiteSq} piece={piece ? { ...piece, size: pieceSize } : undefined}
          sharedPieces={sharedHere?.length ? sharedHere : undefined}
          blockSize={blockSize}
          selected={selectedPos === pos} isMoveFrom={isMoveFrom} isMoveTo={isMoveTo}
          onClick={handlePieceSelect} onContextMenu={handleContextMenu}
          boardStyle={boardStyle} isViewingHistory={isViewingHistory} gameStatus={gameStatus} myColor={myColor}
          amIAtTurn={amIAtTurn}
          gameMode={gameMode}
          redMarked={redMarkedSquares.has(pos)}
          isConnected={isConnected}
        />
      );
    }
  }


  return (
    <div className="flex flex-col lg:flex-row h-dvh w-full overflow-hidden">
      <div className="flex-1 flex flex-col relative overflow-hidden">
        <div className="flex flex-col w-full h-full">
          {/* Top/Center content area */}
          <div className={`flex-1 flex flex-col items-center p-2 w-full overflow-hidden ${gameStatus === "playing" ? "justify-center" : "justify-center"}`}>

            {(gameStatus === "" && !isSearching) ? (
              <div className="text-center p-6 lg:p-12 bg-white dark:bg-stone-900 rounded-3xl lg:rounded-[3rem] shadow-2xl border border-stone-200 dark:border-stone-800 max-w-lg w-full animate-in zoom-in duration-500 my-auto mx-4">
                <h1 className="text-3xl lg:text-6xl font-black mb-6 lg:mb-8 text-stone-900 dark:text-white uppercase tracking-tighter italic">Chess PIE</h1>
                <button
                  onClick={() => { if (!isConnected) return; if (socket) { setIsSearching(true); socket.emit("find_match"); } }}
                  className="w-full py-4 lg:py-7 bg-linear-to-r from-amber-500 to-orange-600 text-white rounded-2xl lg:rounded-4xl font-black text-lg lg:text-xl shadow-xl hover:shadow-orange-500/40 transition-all hover:scale-[1.02] active:scale-[0.98]"
                >
                  {t("quickPlay")}
                </button>
                <div className="mt-6 lg:mt-8 flex flex-col gap-3 lg:gap-4">
                  <button onClick={() => { if (!isConnected) return; if (socket) socket.emit("create_room"); }} className="text-stone-500 dark:text-stone-400 font-bold hover:text-amber-500 transition tracking-widest text-[10px] lg:text-sm uppercase">{t("createPrivateRoom")}</button>
                  <button onClick={() => { if (!isConnected) return; startComputerGame(); }} className="text-stone-500 dark:text-stone-400 font-bold hover:text-green-500 transition tracking-widest text-[10px] lg:text-sm uppercase">{t("vsStockfish")}</button>
                </div>
              </div>
            ) : isSearching ? (
              <div className="flex flex-col items-center justify-center p-8 lg:p-12 bg-white/80 dark:bg-stone-900/80 backdrop-blur-2xl rounded-4xl border border-gray-200 dark:border-white/10 shadow-2xl max-w-sm lg:max-w-lg w-full my-auto mx-4 select-none caret-transparent">
                <div className="w-12 h-12 lg:w-20 lg:h-20 border-4 border-amber-500/20 border-t-amber-500 rounded-full animate-spin mb-6 lg:mb-8" />
                <h2 className="text-xl lg:text-2xl font-black text-stone-900 dark:text-white mb-2 uppercase tracking-tight text-center">{t("findingMatch")}</h2>
                <p className="text-stone-400 text-xs lg:text-sm font-medium mb-6 lg:mb-8 text-center">{t("searchingText")}</p>
                <button onClick={() => { if (socket) { setIsSearching(false); socket.emit("cancel_search"); } }} className="w-full lg:w-auto px-10 py-3 lg:py-4 bg-red-500/10 hover:bg-red-500 text-red-500 hover:text-white rounded-2xl font-bold transition-all border border-red-500/30">{t("cancelSearch")}</button>
              </div>
            ) : (
              <div className="flex flex-col w-full h-full items-center justify-center p-2 lg:p-4">
                {/* Board Container - Flexible area */}
                <div
                  ref={boardContainerRef}
                  className="flex-1 w-full h-full flex items-center justify-center min-h-0 overflow-hidden touch-none"
                >
                  <div className="relative shadow-2xl rounded-xl bg-stone-300 dark:bg-stone-800 p-1 lg:p-2 animate-in zoom-in duration-700">
                    <div
                      className={customBoard ? `grid overflow-hidden rounded-lg shadow-inner` : `grid grid-cols-8 overflow-hidden rounded-lg shadow-inner`}
                      style={{
                        width: blockSize * boardCols,
                        height: blockSize * boardRows,
                        ...(customBoard ? { gridTemplateColumns: `repeat(${boardCols}, 1fr)` } : {})
                      }}
                    >
                      <DndContext sensors={sensors} onDragEnd={handleDragEnd} onDragStart={handleDragStart} onDragCancel={handleDragCancel}>
                        {boardContent}
                        <DragOverlay dropAnimation={null}>
                          {activePiece ? (() => {
                            const p = activePiece as PieceType;
                            return p ? (
                              <div style={{ width: blockSize, height: blockSize, display: 'flex', alignItems: 'center', justifyItems: 'center', pointerEvents: 'none' }}>
                                <PieceRenderer
                                  type={p.type}
                                  color={p.color}
                                  size={blockSize}
                                  boardStyle={boardStyle}
                                  pixels={(p as any).pixels}
                                  image={(p as any).image}
                                />
                              </div>
                            ) : null;
                          })() : null}
                        </DragOverlay>
                      </DndContext>
                    </div>
                  </div>
                </div>
              </div>
            )}
          </div>
        </div>
      </div>

      <GameSidebar
        myColor={myColor} moveHistory={moveHistory} historyIndex={historyIndex}
        navigateHistory={navigateHistory} exitHistoryView={exitHistoryView} isViewingHistory={isViewingHistory}
        chatMessages={chatMessages} onSendMessage={handleSendMessage}
        playerCount={playerCount} currentRoom={currentRoom} gameInfo={gameInfo} gameStatus={gameStatus as any}
        onResign={handleResign} onOfferDraw={() => { if (socket) socket.emit("offer_draw"); }}
        onStartComputerGame={startComputerGame} gameMode={gameMode} setGameMode={setGameMode}
        currentTurn={currentTurn} onLeaveGame={() => { setGameStatus(""); setIsSearching(false); window.location.href = `/${params.locale}/game`; }}
        onMoveClick={onMoveClick}
        boardPieces={displayPieces}
        isCustomGame={isCustomGame}
        onRematch={handleRematchRequest}
        onNextGame={handleNextGame}
        rematchRequested={rematchRequested}
        opponentRematchRequested={opponentRematchRequested}
      />

      {showPromotionDialog && (
        <div className="fixed inset-0 z-100 flex items-center justify-center bg-black/60 backdrop-blur-md p-4 animate-in fade-in duration-300">
          <div className="bg-white dark:bg-stone-900 p-10 rounded-[3rem] shadow-2xl border border-stone-200 dark:border-stone-800 max-w-md w-full text-center">
            <h3 className="text-3xl font-black mb-8 dark:text-white uppercase tracking-tighter">Promotion</h3>
            <div className="grid grid-cols-2 gap-6">
              {['Queen', 'Rook', 'Bishop', 'Knight'].map(t => (
                <button key={t} onClick={() => executePromotion(t)} className="group p-6 bg-stone-100 dark:bg-stone-800/50 rounded-3xl hover:bg-stone-200 transition-all border border-transparent hover:border-amber-500 flex flex-col items-center gap-4">
                  <div className="w-20 h-20 flex items-center justify-center group-hover:scale-110 transition-transform">
                    <Image
                      src={getPieceImage(boardStyle, myColor || 'white', t as any)}
                      alt={t}
                      width={80}
                      height={80}
                      unoptimized
                      className={myColor === 'black' ? 'dark:drop-shadow-[0_0_2px_rgba(255,255,255,0.7)]' : ''}
                    />
                  </div>
                  <span className="text-sm font-black uppercase text-stone-400 group-hover:text-amber-500">{t}</span>
                </button>
              ))}
            </div>
          </div>
        </div>
      )}

      {drawOffer === 'pending' && (
        <div className="absolute inset-0 z-110 flex items-center justify-center bg-black/40 backdrop-blur-xs animate-in fade-in">
          <div className="bg-white dark:bg-stone-900 p-8 rounded-4xl shadow-2xl border border-blue-100 dark:border-stone-800 text-center max-w-sm mx-4 transform animate-in zoom-in-95">
            <div className="w-16 h-16 bg-blue-100 dark:bg-blue-900/30 rounded-full flex items-center justify-center mx-auto mb-4 text-blue-600"><Hand size={32} /></div>
            <h2 className="text-2xl font-black mb-2 dark:text-white">Draw Offered</h2>
            <p className="text-stone-500 text-sm mb-8">Your opponent has offered a draw. Accept?</p>
            <div className="flex gap-3">
              <button onClick={handleDeclineDraw} className="flex-1 px-6 py-3 bg-gray-100 dark:bg-gray-800 text-stone-600 rounded-2xl font-bold">Decline</button>
              <button onClick={handleAcceptDraw} className="flex-1 px-6 py-3 bg-blue-500 text-white rounded-2xl font-bold shadow-lg shadow-blue-500/20">Accept</button>
            </div>
          </div>
        </div>
      )}

      {toastMessage && <Toast message={toastMessage} show={showToast} onClose={() => setShowToast(false)} />}
      {gameResult && (
        <GameEndEffect
          result={gameResult!}
          onClose={() => setGameResult(null)}
          onRematch={handleRematchRequest}
          onNextGame={handleNextGame}
          rematchRequested={rematchRequested}
          opponentRematchRequested={opponentRematchRequested}
        />
      )}
    </div>
  );
}