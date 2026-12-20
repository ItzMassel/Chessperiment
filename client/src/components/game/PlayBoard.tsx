"use client";
import React, { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { Game } from '@/engine/game';
import { BoardClass } from '@/engine/board';
import { Piece } from '@/engine/piece';
import { isNotationMove } from '@/engine/vectorNotation';
import { object_to_notation } from '@/lib/notations';
import { Square } from '@/engine/types';
import PieceRenderer from '@/components/game/PieceRenderer';
import { DndContext, DragEndEvent, DragStartEvent, DragOverlay, useSensor, useSensors, PointerSensor, TouchSensor, KeyboardSensor, MeasuringStrategy } from '@dnd-kit/core';
import { useDraggable, useDroppable } from '@dnd-kit/core';
import { motion, AnimatePresence } from 'framer-motion';
import { RefreshCw, Undo2, AlertCircle, Info, Settings2, ArrowLeft, ZoomIn, ZoomOut, Play, Minus, Plus, ChevronLeft, ChevronRight, ChevronsLeft, ChevronsRight, Globe, Copy, Share2, Eye } from 'lucide-react';
import KillEffect from '@/components/game/KillEffect';
import SpeechBubble from '@/components/game/SpeechBubble';
import AskUserBubble from '@/components/game/AskUserBubble';
import { LogicRunner } from '@/engine/logic/LogicRunner';
import HexPlayBoardRenderer from '@/components/game/HexPlayBoardRenderer';
import { Project } from '@/types/Project';
import { useRouter } from '@/i18n/navigation';
import { useTranslations } from 'next-intl';
import { toast } from 'sonner';
import { useSocket } from '@/context/SocketContext';
import {
    createPieceFromData, findCustomPieceDefinition, samePieceView,
    startHistory, recordMove, viewAt, boardAt, withoutLastMove, isViewingLive, type PlayHistory,
    applyIncomingMove, getPromotionChoices, needsPromotionChoice, getOutcome, describeGameEnded,
    type Outcome, type PromotionChoice,
} from '@/components/game/playLogic';

import EngineToggleCard from '@/components/editor/EngineToggleCard';

// Draggable Piece Component
const DraggablePiece = React.memo(({ piece, size, amIAtTurn }: { piece: Piece; size: number; amIAtTurn: boolean }) => {
    const { attributes, listeners, setNodeRef, transform, isDragging } = useDraggable({
        id: piece.position,
        data: piece,
    });

    const style = transform ? {
        transform: `translate3d(${transform.x}px, ${transform.y}px, 0)`,
        zIndex: 100,
    } : undefined;

    try {
        return (
            <div
                ref={setNodeRef}
                style={style}
                {...(amIAtTurn ? { ...attributes, ...listeners } : {})}
                className={`${amIAtTurn ? 'cursor-grab touch-none' : 'cursor-default'} ${isDragging ? 'opacity-0' : 'opacity-100'} relative z-20 w-full h-full flex items-center justify-center`}
            >
                <PieceRenderer
                    type={piece.type}
                    color={piece.color}
                    size={size}
                    hasLogic={(piece as any).isCustom}
                    variables={(piece as any).variables}
                    pixels={(piece as any).isCustom ? (piece.color === 'white' ? (piece as any).pixelsWhite : (piece as any).pixelsBlack) : undefined}
                    image={(piece as any).image}
                />
            </div>
        );
    } catch (e) {
        console.error("Piece render error:", e);
        return null;
    }
}, (prev, next) => samePieceView(prev.piece, next.piece) && prev.amIAtTurn === next.amIAtTurn && prev.size === next.size);

// Helper to render a human-readable summary of move rules
const VAR_LABELS: Record<string, string> = {
    absDiffX: '|ΔX|', absDiffY: '|ΔY|', diffX: 'ΔX', diffY: 'ΔY',
    dist: 'dist', cooldown: 'cooldown', charge: 'charge', mode: 'mode'
};

function PieceTooltip({ piece, boardRef }: { piece: Piece; boardRef: React.RefObject<HTMLDivElement | null> }) {
    const customPiece = piece as any;
    const isCustom = customPiece.isCustom;
    const rules = customPiece.rules || [];
    const logic = customPiece.logic || [];
    const variables = customPiece.variables || {};

    return (
        <motion.div
            initial={{ opacity: 0, y: 6 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 6 }}
            className="absolute left-full top-0 ml-3 z-200 w-64 bg-white dark:bg-stone-900 rounded-2xl shadow-2xl border border-stone-200 dark:border-stone-700 p-4 pointer-events-none"
        >
            <div className="flex items-center gap-3 mb-3 pb-3 border-b border-stone-100 dark:border-stone-800">
                <div className={`w-8 h-8 rounded-lg flex items-center justify-center text-lg ${piece.color === 'white' ? 'bg-stone-100 text-stone-800' : 'bg-stone-800 text-white'}`}>
                    {piece.type === 'king' ? '♚' : piece.type === 'queen' ? '♛' : piece.type === 'rook' ? '♜' : piece.type === 'bishop' ? '♝' : piece.type === 'knight' ? '♞' : piece.type === 'pawn' ? '♟' : '⚙'}
                </div>
                <div>
                    <h4 className="font-black text-sm text-stone-900 dark:text-white uppercase tracking-tight">{piece.name || piece.type}</h4>
                    <p className="text-[10px] font-bold text-stone-400 uppercase tracking-widest">{piece.color} • {piece.position}</p>
                </div>
            </div>

            {/* Move Rules */}
            {isCustom && rules.length > 0 && (
                <div className="mb-3">
                    <p className="text-[9px] font-black text-stone-400 uppercase tracking-widest mb-1.5">Move Rules</p>
                    <div className="space-y-1 max-h-28 overflow-y-auto">
                        {rules.map((rule: any, i: number) => isNotationMove(rule) ? (
                            <div key={i} className="text-[10px] font-mono font-bold px-2 py-1 rounded-lg bg-stone-100 dark:bg-stone-800 text-stone-700 dark:text-stone-300">
                                {object_to_notation(rule)}
                            </div>
                        ) : (
                            <div key={i} className={`text-[10px] font-bold px-2 py-1 rounded-lg ${rule.result === 'allow' ? 'bg-emerald-50 dark:bg-emerald-900/20 text-emerald-700 dark:text-emerald-400' : 'bg-red-50 dark:bg-red-900/20 text-red-700 dark:text-red-400'}`}>
                                {rule.conditions?.map((c: any, j: number) => (
                                    <span key={j}>
                                        {j > 0 && <span className="text-amber-500 mx-1">{rule.conditions[j-1]?.logic || 'AND'}</span>}
                                        {VAR_LABELS[c.variable] || c.variable} {c.operator === '===' ? '=' : c.operator} {c.value}
                                    </span>
                                ))}
                                <span className="ml-1 opacity-60">→ {rule.result} ({rule.type || 'jump'})</span>
                            </div>
                        ))}
                    </div>
                </div>
            )}

            {/* Logic Triggers */}
            {isCustom && logic.length > 0 && (
                <div className="mb-3">
                    <p className="text-[9px] font-black text-stone-400 uppercase tracking-widest mb-1.5">Logic Triggers</p>
                    <div className="flex flex-wrap gap-1">
                        {logic.map((block: any, i: number) => (
                            <span key={i} className="text-[9px] font-bold bg-indigo-50 dark:bg-indigo-900/20 text-indigo-600 dark:text-indigo-400 px-2 py-0.5 rounded-md">
                                {block.trigger || block.type || 'trigger'}
                            </span>
                        ))}
                    </div>
                </div>
            )}

            {/* Variables */}
            {isCustom && Object.keys(variables).length > 0 && (
                <div>
                    <p className="text-[9px] font-black text-stone-400 uppercase tracking-widest mb-1.5">Variables</p>
                    <div className="grid grid-cols-2 gap-1">
                        {Object.entries(variables).map(([key, val]) => (
                            <div key={key} className="text-[10px] font-bold bg-amber-50 dark:bg-amber-900/10 text-amber-700 dark:text-amber-400 px-2 py-1 rounded-lg">
                                {key}: {String(val)}
                            </div>
                        ))}
                    </div>
                </div>
            )}

            {/* Standard piece hint */}
            {!isCustom && (
                <p className="text-[10px] text-stone-400 italic">Standard {piece.type} — uses default chess movement</p>
            )}
        </motion.div>
    );
}

// Low-dependency Square Component
function BoardSquare({ pos, isWhite, piece, size, onSelect, onContextMenu, isSelected, amIAtTurn, effects, onEffectComplete, onAskAnswer, hideCoordinates, isHighlighted, isCapture, onHover, onHoverLeave }: any) {
    const { setNodeRef, isOver } = useDroppable({ id: pos });

    return (
        <div
            ref={setNodeRef}
            onClick={() => onSelect(pos)}
            onContextMenu={(e) => {
                e.preventDefault();
                onContextMenu(pos);
            }}
            onMouseEnter={() => onHover?.(pos)}
            onMouseLeave={() => onHoverLeave?.()}
            className={`aspect-square relative flex items-center justify-center box-border ${isOver ? 'ring-4 ring-inset ring-amber-400' : ''} ${isSelected ? 'after:content-[""] after:absolute after:inset-0 after:bg-amber-400/30 after:ring-4 after:ring-inset after:ring-amber-400' : ''}`}
            style={{
                backgroundColor: isWhite ? '#ebecd0' : '#779556',
                zIndex: isSelected ? 2 : 1,
                overflow: 'visible'
            }}
        >
            {piece && (
                <DraggablePiece piece={piece} size={size * 0.9} amIAtTurn={amIAtTurn} />
            )}

            {/* Legal-move highlight dot */}
            {isHighlighted && !isCapture && (
                <div
                    className="absolute rounded-full pointer-events-none z-10"
                    style={{
                        width: `${size * 0.33}px`,
                        height: `${size * 0.33}px`,
                        backgroundColor: 'rgba(0, 0, 0, 0.25)',
                    }}
                />
            )}
            {/* Legal-move capture ring */}
            {isHighlighted && isCapture && (
                <div
                    className="absolute rounded-full pointer-events-none z-10"
                    style={{
                        width: `${size * 0.95}px`,
                        height: `${size * 0.95}px`,
                        border: '5px solid rgba(0, 0, 0, 0.25)',
                    }}
                />
            )}

            <AnimatePresence>
                {effects.map((effect: any) => {
                    if (effect.type === 'tell-user') {
                        return (
                            <SpeechBubble
                                key={effect.id}
                                message={effect.params?.message || ''}
                            />
                        );
                    }
                    if (effect.type === 'ask-user') {
                        return (
                            <AskUserBubble
                                key={effect.id}
                                question={effect.params?.question || ''}
                                options={effect.params?.options || []}
                                onAnswer={(answer) => onAskAnswer?.(effect.params?.id, answer, effect.id)}
                            />
                        );
                    }
                    return (
                        <KillEffect
                            key={effect.id}
                            size={size}
                            onComplete={() => onEffectComplete(effect.id)}
                        />
                    );
                })}
            </AnimatePresence>

            {/* Coordinate Labels */}
            {!hideCoordinates && pos.slice(1) === '1' && (
                <span className={`absolute bottom-0.5 right-0.5 text-[9px] font-black select-none pointer-events-none ${isWhite ? 'text-[#779556]' : 'text-[#ebecd0]'}`}>
                    {pos[0]}
                </span>
            )}
            {!hideCoordinates && pos[0] === 'a' && (
                <span className={`absolute top-0.5 left-0.5 text-[9px] font-black select-none pointer-events-none ${isWhite ? 'text-[#779556]' : 'text-[#ebecd0]'}`}>
                    {pos.slice(1)}
                </span>
            )}
        </div>
    );
}

// Wrapper interface to adapt to project structure
interface PlayBoardProps {
    project: Project | null;
    projectId?: string;
    roomId?: string;
    mode?: 'online' | 'local';
    isMarketplace?: boolean;
    initialBoardState?: any;
    /** Leaves the page the board is on (a room page has its own way out). Used by the back button. */
    onLeave?: () => void;
}

export default function PlayBoard({ project, projectId, roomId, mode, isMarketplace, initialBoardState, onLeave }: PlayBoardProps) {
    const t = useTranslations('PlayBoard');
    const router = useRouter();
    const socket = useSocket();

    // Use local state for project to allow hydration from socket
    const [activeProject, setActiveProject] = useState<Project | null>(project);

    // -- Initialize Game from Project Data first, then use local state --
    const [game, setGame] = useState<Game | null>(null);
    const [board, setBoard] = useState<BoardClass | null>(null);
    const [isMounted, setIsMounted] = useState(false);
    const [selectedSquare, setSelectedSquare] = useState<Square | null>(null);
    const [activePiece, setActivePiece] = useState<Piece | null>(null);
    const [logs, setLogs] = useState<{ msg: string, type: 'info' | 'move' | 'effect' }[]>([]);
    const [activeEffects, setActiveEffects] = useState<{ id: number, type: string, position: Square, params?: Record<string, any> }[]>([]);

    // -- New State for Replicated Features --
    const [zoom, setZoom] = useState(1);
    const [validationEnabled, setValidationEnabled] = useState(true);

    // P1a: Piece hover tooltip
    const [hoveredSquare, setHoveredSquare] = useState<Square | null>(null);
    const [showPieceInfo, setShowPieceInfo] = useState(true);
    const boardContainerRef = useRef<HTMLDivElement | null>(null);

    // Online State
    const [myColor, setMyColor] = useState<"white" | "black" | null>(null);
    const [isOnline, setIsOnline] = useState(mode !== 'local'); // Default to online unless explicitly local
    const [waitingForOpponent, setWaitingForOpponent] = useState(isOnline);
    const [serverBoardState, setServerBoardState] = useState<any>(null);

    // History State
    const [moveHistory, setMoveHistory] = useState<string[]>([]);
    // One board per position. `game` always holds the live position; looking at an older
    // one only changes what `board` shows, so a move of the opponent still lands on the live game.
    const [history, setHistory] = useState<PlayHistory>({ boards: [], viewIndex: 0 });
    const historyRef = useRef<PlayHistory>(history);
    const commitHistory = useCallback((next: PlayHistory) => {
        historyRef.current = next;
        setHistory(next);
    }, []);
    const historySnapshots = history.boards;
    const viewIndex = history.viewIndex;
    const isLiveView = viewIndex === historySnapshots.length - 1;
    const [copySuccess, setCopySuccess] = useState(false);

    // Engine toggle state (local play only)
    const [engineEnabled, setEngineEnabled] = useState(false);
    const [engineColor, setEngineColor] = useState<'white' | 'black'>('black');

    // Game-over state
    const [gameOver, setGameOver] = useState(false);
    const [gameResultMessage, setGameResultMessage] = useState<string | null>(null);
    // A pawn has reached the last row: the player picks the piece it becomes
    const [pendingPromotion, setPendingPromotion] = useState<{ from: Square; to: Square } | null>(null);

    const sensors = useSensors(
        useSensor(PointerSensor, { activationConstraint: { distance: 8 } }),
        useSensor(TouchSensor, { activationConstraint: { delay: 150, tolerance: 5 } }),
        useSensor(KeyboardSensor)
    );
    const initializedProjectIdRef = useRef<string | null>(null);
    const lastLocalMoveRef = useRef<{ from: string, to: string } | null>(null);
    const myColorRef = useRef<"white" | "black" | null>(null);
    const gameRef = useRef<Game | null>(null);
    const boardRef = useRef<BoardClass | null>(null);
    const activeProjectRef = useRef<Project | null>(project);

    useEffect(() => {
        if (project) {
            setActiveProject(project);
        }
    }, [project]);
    activeProjectRef.current = activeProject;

    // -- Helpers --
    const isHex = activeProject?.gridType === 'hex';

    const toAlgebraic = (coord: string, bH: number): string => {
        if (!coord.includes(',')) return coord;
        // For hex boards, keep the axial coordinate string as-is
        // (hex coords can be negative, which breaks algebraic notation)
        if (isHex) return coord;
        const [x, y] = coord.split(',').map(Number);
        const file = String.fromCharCode(97 + x);
        const rank = bH - y;
        return `${file}${rank}`;
    };

    const getNormalizedSquareLogic = (project: Project) => {
        const normalizedSquareLogic: Record<string, any> = {};
        const actualHeight = project.rows || 8;
        if (project.squareLogic) {
            Object.entries(project.squareLogic).forEach(([sqId, def]) => {
                const algSq = toAlgebraic(sqId, actualHeight);
                const varRecord: Record<string, any> = {};
                const randomVars: Record<string, { min: number, max: number }> = {};
                if (def.variables && Array.isArray(def.variables)) {
                    def.variables.forEach((v: any) => {
                        varRecord[v.name || v.id] = v.value;
                        if (v.isRandom) {
                            randomVars[v.name || v.id] = { min: Number(v.min) || 0, max: Number(v.max) || 0 };
                        }
                    });
                }
                normalizedSquareLogic[algSq] = {
                    logic: def.logic || [],
                    variables: varRecord,
                    squareId: algSq,
                    randomVars
                };
            });
        }
        return normalizedSquareLogic;
    };

    // Initial Setup Effect
    useEffect(() => {
        console.log("[INIT-EFFECT] Running. activeProject:", activeProject?.id, "initialBoardState:", !!initialBoardState, "hasSquares:", !!(initialBoardState?.squares));
        setIsMounted(true);
        if (!activeProject) {
            console.log("[INIT-EFFECT] No active project — returning");
            return;
        }
        // Online mode: never fall back to placedPieces. Wait for server boardState.
        const effectiveBoardState = serverBoardState || initialBoardState;
        if (isOnline && !(effectiveBoardState && effectiveBoardState.squares)) {
            console.log("[INIT-EFFECT] Online mode: no server boardState yet, skipping engine creation — waiting for socket event");
            return;
        }
        try {
            console.log("[INIT-EFFECT] Initializing board with project:", activeProject.id);
            // Reconstruct the board from project data
            const {
                rows = 8,
                cols = 8,
                placedPieces = {},
                activeSquares = [],
                customPieces = []
            } = activeProject;

            // Create squares map for board constructor
            const initialSquares: Record<string, Piece | null> = {};
            const actualHeight = activeProject.rows || 8;

            // If we have an initial board state from the server, use it. Otherwise use project defaults.
            const effectiveBoardState = serverBoardState || initialBoardState;
            if (effectiveBoardState && effectiveBoardState.squares) {
                const boardEntries = Object.entries(effectiveBoardState.squares).filter(([_, p]) => p);
                console.log("[INIT] Using server boardState — source:", serverBoardState ? "rejoin_game" : "probe", "pieces:", boardEntries.length, "activeProject.id:", activeProject.id);
                Object.entries(effectiveBoardState.squares).forEach(([sq, pData]: [string, any]) => {
                    if (!pData) return;
                    // For custom pieces, we still need the original definitions for assets/logic
                    const newPiece = createPieceFromData(pData.id, pData.type, pData.color, sq, customPieces);
                    if (newPiece) {
                        if (pData.variables) (newPiece as any).variables = { ...pData.variables };
                        newPiece.hasMoved = pData.hasMoved || false;
                        initialSquares[sq] = newPiece;
                    }
                });
                console.log("[INIT] Created initialSquares entries:", Object.keys(initialSquares).length);
            } else {
                console.log("[INIT] Falling back to placedPieces — effectiveBoardState:", !!effectiveBoardState, "hasSquares:", !!(effectiveBoardState?.squares), "activeProject.id:", activeProject.id, "source:", serverBoardState ? "rejoin_game" : (initialBoardState ? "probe" : "none"));
                Object.entries(placedPieces).forEach(([sq, pData]: [string, any]) => {
                    const normalizedSq = toAlgebraic(sq, actualHeight);

                    if (activeSquares.length > 0) {
                        const normalizedActive = activeSquares.map((a: string) => toAlgebraic(a, actualHeight));
                        if (!normalizedActive.includes(normalizedSq)) return;
                    }

                    const pieceId = `${normalizedSq}_${pData.color}_${pData.type}_${Date.now()}`;
                    const newPiece = createPieceFromData(pieceId, pData.type, pData.color, normalizedSq, customPieces);

                    if (newPiece) {
                        initialSquares[normalizedSq] = newPiece;
                    }
                });
            }

            const normalizedSquareLogic = getNormalizedSquareLogic(activeProject);

            const newBoard = new BoardClass(
                initialSquares,
                activeSquares.length > 0 ? activeSquares.map((a: string) => toAlgebraic(a, actualHeight)) : undefined,
                cols,
                rows,
                activeProject.gridType || 'square',
                normalizedSquareLogic
            );
            newBoard.pieceDefinitions = customPieces;

            const newGame = new Game(newBoard);
            setGame(newGame);
            gameRef.current = newGame;
            setBoard(newGame.getBoard());
            boardRef.current = newGame.getBoard();

            // The position that is shown starts as the live one again. (A rejoin used to keep an old
            // view index next to the new one-entry history, which blocked every move.)
            commitHistory(startHistory(newGame.getBoard()));
            setSelectedSquare(null);
            setPendingPromotion(null);

            // Online, the server's move list is the one that counts (see rejoin_game)
            if (!isOnline && (initializedProjectIdRef.current !== activeProject.id || moveHistory.length === 0)) {
                setMoveHistory(activeProject.history || []);
            }
            initializedProjectIdRef.current = activeProject.id || null;

            setLogs([{ msg: 'Game Initialized', type: 'info' }]);

        } catch (err) {
            console.error("[PlayBoard] Initialization error:", err);
            toast.error(t('loadFailed'));
        }
    }, [activeProject, serverBoardState]);

    // Socket Connection. The player is registered by lib/socket.ts as soon as the socket connects
    // (before anything emitted here), so only the room has to be joined. It is joined again after
    // every reconnect, but not when the page merely regains focus.
    useEffect(() => {
        if (!isOnline || !roomId || !socket) return;

        const register = () => {
            const pId = localStorage.getItem("chess_player_id") || undefined;
            socket.emit("join_room", { roomId, pId });
        };

        if (socket.connected) register();
        socket.on("connect", register);

        return () => {
            socket.off("connect", register);
        };
    }, [socket, isOnline, roomId]);

    // -- Result of the game --
    const addLog = useCallback((msg: string, type: 'info' | 'move' | 'effect' = 'info') => {
        setLogs(prev => [{ msg, type }, ...prev].slice(0, 50));
    }, []);

    const colorName = useCallback((c: 'white' | 'black') => t(c), [t]);

    const describeOutcome = useCallback((outcome: Outcome): string => {
        switch (outcome.kind) {
            case 'checkmate': return t('checkmate', { winner: colorName(outcome.winner) });
            case 'stalemate': return t('stalemate');
            case 'draw':
                return outcome.reason === 'insufficient-material' ? t('drawInsufficientMaterial')
                    : outcome.reason === 'threefold-repetition' ? t('drawThreefoldRepetition')
                    : outcome.reason === 'fifty-move' ? t('drawFiftyMove')
                    : outcome.reason === 'no-kings' ? t('drawNoKings')
                    : t('draw');
            case 'king-lost':
                return outcome.winner ? t('kingLost', { winner: colorName(outcome.winner) }) : t('kingLostBoth');
            default: return t('gameOver');
        }
    }, [t, colorName]);

    // Shows the result once a move or an answer has ended the game. Returns whether it has ended.
    const announceOutcome = useCallback((currentGame: Game, serverStatus?: string): boolean => {
        const outcome = getOutcome(currentGame, serverStatus);
        if (!outcome) return false;
        const text = describeOutcome(outcome);
        if (outcome.kind === 'ended') {
            // The server declared the game ended but the local engine disagrees: the server is the authority
            setGameResultMessage(prev => prev ?? text);
        } else {
            setGameResultMessage(text);
        }
        setGameOver(true);
        setPendingPromotion(null);
        addLog(text, 'effect');
        return true;
    }, [describeOutcome, addLog]);

    // The server ended the game (resigned, left, checkmate...)
    const showGameEnd = useCallback((data: { result?: string; reason?: string } | null | undefined) => {
        const end = describeGameEnded(data, myColorRef.current);
        const headline = end.result === 'win' ? t('youWon')
            : end.result === 'loss' ? t('youLost')
            : end.result === 'draw' ? t('draw')
            : t('gameEnded');
        const detail = end.reason === 'resigned' ? t('reasonResigned')
            : end.reason === 'checkmate' ? t('reasonCheckmate')
            : end.reason === 'stalemate' ? t('reasonStalemate')
            : end.reason === 'custom' ? t('reasonCustom')
            : '';
        const text = detail ? `${headline} ${detail}` : headline;
        setGameResultMessage(prev => prev ?? text);
        setGameOver(true);
        setWaitingForOpponent(false);
        setPendingPromotion(null);
        addLog(text, 'effect');
    }, [t, addLog]);

    // Socket Event Handlers
    useEffect(() => {
        if (!socket || !isOnline) return;

        const showOpenAsks = (asks?: any[]) => {
            if (!asks?.length) return;
            setActiveEffects(prev => [
                ...prev.filter(e => e.type !== 'ask-user'),
                ...asks.map(({ position, ...params }) => ({ id: Date.now() + Math.random(), type: 'ask-user', position, params })),
            ]);
        };

        const onRoomCreated = (data: any) => {
            setMyColor(data.color);
            myColorRef.current = data.color;
            setWaitingForOpponent(true);
        };

        const onJoinedRoom = (data: any) => {
            showOpenAsks(data.asks);
            setMyColor(data.color);
            myColorRef.current = data.color;
            setWaitingForOpponent(true);
            if (data.boardState && data.boardState.squares) {
                setServerBoardState(data.boardState);
            }
            if (data.customData) {
                setActiveProject(data.customData);
            }
        };

        const onStartGame = (data: any) => {
            setWaitingForOpponent(false);
            toast.success(t('gameStarted'));
            if (data.boardState && data.boardState.squares) {
                setServerBoardState(data.boardState);
            }
            if (data.customData) {
                setActiveProject(data.customData);
            }
        };

        const onRejoinGame = (data: any) => {
            showOpenAsks(data.asks);
            const colorMap: any = { 'white': 'white', 'black': 'black' };
            const resolvedColor = colorMap[data.color] || null;
            setMyColor(resolvedColor);
            myColorRef.current = resolvedColor;

            if (data.status === 'playing') setWaitingForOpponent(false);
            if (data.status === 'ended') showGameEnd(data);
            // The engine is rebuilt from the server's board; the history and the view restart with it
            if (data.boardState && data.boardState.squares) {
                setServerBoardState(data.boardState);
            }
            if (data.customData) {
                setActiveProject(data.customData);
            }
            if (data.history && data.history.length > 0) {
                setMoveHistory(data.history);
            }
        };

        const onRoomNotFound = (data: any) => {
            // If we have active project data, we should CREATE the room instead
            const projectData = activeProjectRef.current;
            if (projectData && roomId) {
                socket.emit("create_room", {
                    roomId: roomId,
                    customData: projectData,
                    isCustom: true
                });
            } else {
                toast.error(t('roomNotFound'));
            }
        };

        const onMove = (data: any) => {
            const currentGame = gameRef.current;
            if (!currentGame) {
                // No engine yet: it is built from the board the server sends
                if (data.boardState && data.boardState.squares) setServerBoardState(data.boardState);
                return;
            }
            if (!data.from || !data.to) return;

            // The move belongs to the live game, whatever position is being looked at right now
            if (!applyIncomingMove(currentGame, data)) {
                // This engine disagrees with the server: take the server's board
                if (data.boardState?.squares) setServerBoardState(data.boardState);
                return;
            }

            // The server sends every move to both players; `turn` is the side to move afterwards
            const mover = data.turn === 'w' ? 'black' : data.turn === 'b' ? 'white' : null;
            const moveDesc = data.san || `${data.from} -> ${data.to}`;
            addLog(`${mover && mover === myColorRef.current ? t('yourMove') : t('opponentMove')}: ${moveDesc}`, 'move');
            new Audio('/sounds/move-self.mp3').play().catch(() => { });

            commitHistory(recordMove(historyRef.current, currentGame.getBoard()));
            setMoveHistory(prev => [...prev, moveDesc]);
            setPendingPromotion(null);
            // Somebody who is looking at an older position keeps looking at it
            if (isViewingLive(historyRef.current)) {
                const liveCopy = currentGame.getBoard().clone();
                setBoard(liveCopy);
                boardRef.current = liveCopy;
            }

            announceOutcome(currentGame, data.gameStatus);
        };

        const onAskAnswered = (data: any) => {
            setActiveEffects(prev => prev.filter(e => e.type !== 'ask-user' || e.params?.id !== data.askId));
            const currentGame = gameRef.current;
            if (!currentGame || !LogicRunner.answerUser(currentGame.getBoard(), data.askId, data.answer)) {
                // Joined after the question was asked: take the server's board instead
                if (data.boardState?.squares) setServerBoardState(data.boardState);
                if (data.gameStatus === 'ended') {
                    setGameResultMessage(prev => prev ?? t('gameOver'));
                    setGameOver(true);
                }
                return;
            }
            // What the answer set going changed the live position: the latest entry of the history
            const live = currentGame.getBoard();
            const h = historyRef.current;
            const boards = [...h.boards];
            boards[boards.length - 1] = live.clone();
            commitHistory({ ...h, boards });
            if (isViewingLive(historyRef.current)) {
                const liveCopy = live.clone();
                setBoard(liveCopy);
                boardRef.current = liveCopy;
            }
            announceOutcome(currentGame, data.gameStatus);
        };

        const onGameEnded = (data: any) => {
            showGameEnd(data);
            new Audio('/sounds/game-end.mp3').play().catch(() => { });
        };

        const onOpponentDisconnected = () => {
            toast.info(t('opponentDisconnected'));
        };

        const onError = (data: any) => {
            console.warn("[Socket] Server error:", data?.message);
            toast.error(data?.message || t('invalidMove'));
        };

        socket.on("room_created", onRoomCreated);
        socket.on("joined_room", onJoinedRoom);
        socket.on("start_game", onStartGame);
        socket.on("rejoin_game", onRejoinGame);
        socket.on("room_not_found", onRoomNotFound);
        socket.on("move", onMove);
        socket.on("ask_answered", onAskAnswered);
        socket.on("game_ended", onGameEnded);
        socket.on("opp_disconnected", onOpponentDisconnected);
        socket.on("error", onError);

        return () => {
            socket.off("room_created", onRoomCreated);
            socket.off("joined_room", onJoinedRoom);
            socket.off("start_game", onStartGame);
            socket.off("rejoin_game", onRejoinGame);
            socket.off("room_not_found", onRoomNotFound);
            socket.off("move", onMove);
            socket.off("ask_answered", onAskAnswered);
            socket.off("game_ended", onGameEnded);
            socket.off("opp_disconnected", onOpponentDisconnected);
            socket.off("error", onError);
        };
    }, [socket, isOnline, roomId, t, addLog, announceOutcome, showGameEnd, commitHistory]);

    // Engine Move Execution
    useEffect(() => {
        if (!engineEnabled || !game || !board || isOnline || gameOver) return;

        const currentTurn = board.getTurn();
        if (currentTurn !== engineColor) return;

        // Only move if we are at the latest state in history (prevent engine moving during undo/viewing)
        if (!isLiveView) return;

        const timer = setTimeout(() => {
            // Use refs to ensure we always have the latest game state
            const g = gameRef.current;
            if (!g) return;

            const legalMoves = g.getLegalMoves(engineColor);
            if (legalMoves.length > 0) {
                const move = legalMoves[Math.floor(Math.random() * legalMoves.length)];
                executeMove(move.from, move.to);
            }
        }, 800);

        return () => clearTimeout(timer);
    }, [engineEnabled, engineColor, board, game, isLiveView, isOnline, gameOver]);


    // -- Prototype Logic --

    const squares = useMemo(() => board ? board.getSquares() : {}, [board]);
    const currentTurn = board ? board.getTurn() : "white";

    // P0: Compute legal moves for the selected piece
    const highlightedSquares = useMemo(() => {
        if (!selectedSquare || !game || !board || !isLiveView) return new Set<string>();
        const piece = board.getSquares()[selectedSquare];
        if (!piece) return new Set<string>();
        if (isOnline) { } // Server decides validity
        else if (validationEnabled && piece.color !== currentTurn) return new Set<string>();
        const legalMoves = game.getLegalMoves(piece.color);
        const movesFromSelected = legalMoves.filter(m => m.from === selectedSquare);
        return new Set(movesFromSelected.map(m => m.to));
    }, [selectedSquare, game, board, currentTurn, validationEnabled, isOnline, myColor, isLiveView]);

    // Effects come from the board the game plays on. `board` is replaced by a copy after
    // every move, and copies never fire anything.
    useEffect(() => {
        const engineBoard = game?.getBoard();
        if (!engineBoard) return;
        const handleEffect = (effect: { type: string, position: Square, params?: Record<string, any> }) => {
            const id = Date.now() + Math.random();
            // The same block asking again replaces its still-open question
            setActiveEffects(prev => [
                ...prev.filter(e => effect.type !== 'ask-user' || e.params?.id !== effect.params?.id),
                { ...effect, id },
            ]);
            addLog(`Effect: ${effect.type} at ${effect.position}`, 'effect');
            if (effect.type === 'tell-user') {
                setTimeout(() => {
                    setActiveEffects(prev => prev.filter(e => e.id !== id));
                }, 4000);
            }
        };

        engineBoard.addEffectListener(handleEffect);
        return () => engineBoard.removeEffectListener(handleEffect);
    }, [game, addLog]);

    // Listen for 'win' effect from custom piece logic
    useEffect(() => {
        const engineBoard = game?.getBoard();
        if (!engineBoard) return;
        const handleWin = (effect: { type: string, position: Square, params?: Record<string, any> }) => {
            if (effect.type === 'win') {
                const winner = effect.position === 'white_win' ? t('white') : t('black');
                const text = t('customRuleWins', { winner });
                setGameResultMessage(prev => prev ?? text);
                setGameOver(true);
                setPendingPromotion(null);
                addLog(text, 'effect');
            }
        };
        engineBoard.addEffectListener(handleWin);
        return () => engineBoard.removeEffectListener(handleWin);
    }, [game, addLog, t]);

    const handleEffectComplete = (id: number) => {
        setActiveEffects(prev => prev.filter(e => e.id !== id));
    };

    // Resumes the paused piece-logic chain with the player's pick, then dismisses the prompt.
    const handleAskAnswer = useCallback((askId: string | undefined, answer: string, effectId: number) => {
        const currentGame = gameRef.current;
        if (askId && isOnline) {
            // The server runs what follows and tells both players (see onAskAnswered)
            socket?.emit("answer_ask", { askId, answer });
        } else if (askId && currentGame && LogicRunner.answerUser(currentGame.getBoard(), askId, answer)) {
            // The blocks that just ran may have changed the board.
            const newBoard = currentGame.getBoard().clone();
            setBoard(newBoard);
            boardRef.current = newBoard;
        }
        setActiveEffects(prev => prev.filter(e => e.id !== effectId));
        addLog(t('answered', { answer }), 'effect');
    }, [addLog, isOnline, socket, t]);

    // -- History Navigation --
    // Looking at an older position only changes what is shown. The live game is not touched, so
    // moves that arrive meanwhile (and the undo) still work on the latest position.
    const jumpToSnapshot = (index: number) => {
        const h = historyRef.current;
        if (!h.boards[index]) return;
        const live = gameRef.current;
        const shown = index === h.boards.length - 1 && live ? live.getBoard().clone() : boardAt(h, index);
        if (!shown) return;
        commitHistory(viewAt(h, index));
        setBoard(shown);
        boardRef.current = shown;
        setSelectedSquare(null);
        setActivePiece(null);
    };

    const handleDragStart = (e: DragStartEvent) => {
        if (!squares) return;
        if (gameOver || pendingPromotion) return;
        if (!isLiveView) return;
        if (isOnline && !myColor) return; // spectators only watch

        const piece = squares[e.active.id as Square];
        if (isOnline) {
            if (piece) {
                setActivePiece(piece);
                setSelectedSquare(e.active.id as Square);
            }
        } else if (piece && (!validationEnabled || piece.color === currentTurn)) {
            setActivePiece(piece);
            setSelectedSquare(e.active.id as Square);
        }
    };

    // What a move with a promotion is called in the move list
    const promotionSuffix = (promotion?: string) => {
        if (!promotion) return '';
        const choice = board && getPromotionChoices(board, activeProject?.customPieces).find(c => c.value === promotion);
        return ` = ${choice?.custom ? choice.name : promotion.toUpperCase()}`;
    };

    const executeMove = (from: Square, to: Square, promotion?: string) => {
        if (!game || !board || !squares || gameOver) return false;

        if (isOnline) {
            if (socket) {
                // The server checks the move and builds its own notation of it
                socket.emit("move", { from, to, promotion, san: `${from} -> ${to}${promotionSuffix(promotion)}` });
            }
            return true;
        }

        let success = false;
        if (validationEnabled) {
            success = game.makeMove(from, to, promotion);
        } else {
            success = game.forceMove(from, to, promotion);
        }

        if (success) {
            const moveDesc = `${from} -> ${to}${promotionSuffix(promotion)}`;
            addLog(`${t('yourMove')}: ${moveDesc}`, 'move');
            const sound = new Audio('/sounds/move-self.mp3');
            sound.play().catch(() => { });

            commitHistory(recordMove(historyRef.current, game.getBoard()));
            setMoveHistory(prev => [...prev, moveDesc]);

            if (announceOutcome(game)) {
                new Audio('/sounds/game-end.mp3').play().catch(() => { });
            }
        } else {
            console.warn(`[Engine] Move rejected or prevented: ${from} -> ${to}`);
        }

        const newBoard = game.getBoard().clone();
        setBoard(newBoard);
        boardRef.current = newBoard;
        return success;
    };

    // A move made by the player: a pawn that reaches the last row first asks which piece it becomes
    const attemptMove = (from: Square, to: Square): boolean => {
        if (!game || gameOver) return false;
        const piece = game.getBoard().getPiece(from);
        const mayMove = !piece ? false
            : isOnline ? (!!myColor && piece.color === myColor && game.getTurn() === myColor)
            : (!validationEnabled || piece.color === game.getTurn());
        if (mayMove && needsPromotionChoice(game, from, to, isOnline || validationEnabled)) {
            setPendingPromotion({ from, to });
            setSelectedSquare(null);
            return true;
        }
        return executeMove(from, to);
    };

    const confirmPromotion = (choice: PromotionChoice) => {
        const pending = pendingPromotion;
        setPendingPromotion(null);
        if (pending) executeMove(pending.from, pending.to, choice.value);
    };

    const handleSquareClick = (pos: Square) => {
        if (gameOver || pendingPromotion) return;
        if (!isLiveView) return;
        if (isOnline && !myColor) return;

        if (isOnline) {
            if (selectedSquare) {
                if (selectedSquare === pos) {
                    setSelectedSquare(null);
                } else {
                    attemptMove(selectedSquare, pos);
                    setSelectedSquare(null);
                }
            } else {
                const piece = squares[pos];
                if (piece) setSelectedSquare(pos);
            }
            return;
        }

        if (selectedSquare) {
            if (selectedSquare === pos) {
                setSelectedSquare(null);
            } else {
                const moveSuccess = attemptMove(selectedSquare, pos);
                if (moveSuccess) {
                    setSelectedSquare(null);
                } else {
                    const pieceOnTarget = squares[pos];
                    if (pieceOnTarget && (!validationEnabled || pieceOnTarget.color === currentTurn)) {
                        setSelectedSquare(pos);
                    } else {
                        setSelectedSquare(null);
                    }
                }
            }
        } else {
            const piece = squares[pos];
            if (piece && (!validationEnabled || piece.color === currentTurn)) {
                setSelectedSquare(pos);
            }
        }
    };

    const handleRightClick = (pos: Square) => {
        const piece = squares[pos];
        if (!piece || !activeProject) return;

        // Find if it's a custom piece
        const customProto = findCustomPieceDefinition(activeProject.customPieces, piece.type);

        if (customProto && !isMarketplace) {
            toast(`Edit ${customProto.name}?`, {
                action: {
                    label: 'Edit',
                    onClick: () => router.push(`/editor/${projectId}/piece-editor?pieceId=${customProto.id}`)
                },
                description: "Jump to Piece Editor to modify logic/pixels."
            });
        }
    };

    const handleDragEnd = (e: DragEndEvent) => {
        if (gameOver || pendingPromotion) return;
        if (!isLiveView) return;
        setActivePiece(null);

        const { active, over } = e;
        if (over && active.id !== over.id) {
            attemptMove(active.id as Square, over.id as Square);
        }
        setSelectedSquare(null);
    };

    // Takes the last move back: the board of the position before it is played on again, with its
    // turn, moved flags, history, winner and disabled squares exactly as they were.
    const handleUndo = () => {
        if (isOnline) return; // Undo disabled in online mode for now
        const earlier = withoutLastMove(historyRef.current);
        if (!earlier) return;
        const restoredBoard = boardAt(earlier, earlier.viewIndex);
        if (!restoredBoard) return;

        const restoredGame = new Game(restoredBoard);
        setGame(restoredGame);
        gameRef.current = restoredGame;
        const shown = restoredBoard.clone();
        setBoard(shown);
        boardRef.current = shown;
        commitHistory(earlier);
        setMoveHistory(prev => prev.slice(0, -1));
        setSelectedSquare(null);
        setActivePiece(null);
        setPendingPromotion(null);
        setGameOver(false);
        setGameResultMessage(null);
        addLog(t('undo'), 'info');
    };

    const handleReset = () => {
        if (isOnline) return;
        window.location.reload();
    };

    // Leaving a room tells the server, so the other player does not wait for somebody who is gone
    const handleBack = () => {
        if (onLeave) {
            onLeave();
            return;
        }
        if (isOnline && roomId && socket) socket.emit("leave_room", { roomId });
        router.push(isMarketplace ? '/marketplace' : projectId ? `/editor/${projectId}` : '/game');
    };

    const handleCopyRoomCode = async () => {
        if (!roomId) return;
        try {
            await navigator.clipboard.writeText(roomId);
            setCopySuccess(true);
            setTimeout(() => setCopySuccess(false), 2000);
            toast.success(t('codeCopied'));
        } catch (err) {
            console.error('Failed to copy:', err);
            toast.error(t('copyFailed'));
        }
    };

    const handleShareGame = async () => {
        if (!roomId) return;
        const link = projectId
            ? `${window.location.origin}/editor/${projectId}/play?roomId=${roomId}&mode=online`
            : `${window.location.origin}/game/${roomId}`;
        if (navigator.share) {
            try {
                await navigator.share({
                    title: `Join my ${activeProject?.name} game!`,
                    text: `Join my custom chess variant: ${activeProject?.name}`,
                    url: link,
                });
            } catch (err) {
                if ((err as Error).name !== 'AbortError') {
                    console.error('Share failed:', err);
                }
            }
        } else {
            try {
                await navigator.clipboard.writeText(link);
                setCopySuccess(true);
                setTimeout(() => setCopySuccess(false), 2000);
                toast.success(t('linkCopied'));
            } catch (err) {
                console.error('Failed to copy:', err);
                toast.error(t('copyFailed'));
            }
        }
    };


    // -- Rendering --

    if (!isMounted) {
        return (
            <div className="min-h-screen flex items-center justify-center">
                <div className="flex flex-col items-center gap-4">
                    <div className="animate-spin rounded-full h-12 w-12 border-b-2 border-amber-500"></div>
                    <div className="text-stone-400 font-bold uppercase tracking-widest text-xs animate-pulse">
                        {t('loading')}
                    </div>
                </div>
            </div>
        );
    }

    if (!activeProject && isOnline) {
        return (
            <div className="min-h-screen flex items-center justify-center">
                <div className="flex flex-col items-center gap-4">
                    <div className="animate-spin rounded-full h-12 w-12 border-b-2 border-amber-500"></div>
                    <div className="text-stone-400 font-bold uppercase tracking-widest text-xs animate-pulse">
                        {t('synchronizing')}
                    </div>
                </div>
            </div>
        );
    }

    if (!activeProject || !board || !game) return null;

    const gridType = activeProject.gridType || 'square';
    const bW = board.width || 8;
    const bH = board.height || 8;
    const allFiles = Array.from({ length: bW }, (_, i) => String.fromCharCode(97 + i));
    const allRanks = Array.from({ length: bH }, (_, i) => String(bH - i));

    const isFlipped = myColor === 'black';
    const files = isFlipped ? [...allFiles].reverse() : allFiles;
    const ranks = isFlipped ? [...allRanks].reverse() : allRanks;

    // For hex boards: build a set of active square keys (hex coord strings)
    const hexActiveSquareKeys = gridType === 'hex'
        ? new Set(activeProject.activeSquares || [])
        : new Set<string>();


    return (
        <div className="min-h-screen flex flex-col">
            {/* Simple Header */}
            <div className="h-14 flex items-center justify-between gap-3 px-4 border-b border-stone-800 z-50">
                <button onClick={handleBack} className="text-stone-400 hover:text-white flex items-center gap-2 min-w-0">
                    <ArrowLeft size={18} className="shrink-0" /> <span className="truncate">{isOnline ? t('leaveRoom') : t('back')}</span>
                </button>
                {isOnline && roomId && (
                    <div className="flex items-center gap-2 px-3 py-1 bg-stone-800 rounded-lg border border-stone-700 shrink-0">
                        <Globe size={14} className="text-amber-500" />
                        <span className="text-xs font-mono text-stone-400">{t('room')}: <span className="text-white font-bold">{roomId}</span></span>
                    </div>
                )}
            </div>

            {/* Bottom padding on phones: the floating AI button sits below the board there */}
            <div className="flex-1 flex flex-col lg:flex-row gap-8 p-4 pb-24 lg:p-8 max-w-7xl mx-auto w-full justify-center">

                {/* Board Area */}
                <div data-board-area className="flex-1 min-w-0 flex flex-col items-center justify-center min-h-0 relative">

                    {gameOver && (
                        <div className="absolute inset-0 z-50 flex flex-col items-center justify-center bg-black/70 backdrop-blur-sm rounded-xl">
                            <div className="bg-stone-900/90 rounded-2xl p-8 max-w-sm text-center border border-amber-500/30 shadow-2xl">
                                <div className="w-16 h-16 mx-auto mb-4 rounded-full bg-amber-500/20 flex items-center justify-center">
                                    <span className="text-3xl text-amber-500 font-black">!</span>
                                </div>
                                <h3 className="text-2xl font-black text-white mb-2">{t('gameOver')}</h3>
                                <p className="text-amber-400 font-bold text-lg mb-6">{gameResultMessage}</p>
                                <div className="flex gap-3 justify-center">
                                    <button
                                        onClick={isOnline ? handleBack : handleReset}
                                        className="px-6 py-3 bg-amber-500 hover:bg-amber-600 text-white font-bold rounded-xl transition-colors"
                                    >
                                        {isOnline ? t('backToLobby') : t('newGame')}
                                    </button>
                                    {!isOnline && (
                                        <button
                                            onClick={handleUndo}
                                            className="px-6 py-3 bg-stone-700 hover:bg-stone-600 text-white font-bold rounded-xl transition-colors"
                                        >
                                            {t('undo')}
                                        </button>
                                    )}
                                </div>
                            </div>
                        </div>
                    )}

                    {waitingForOpponent && (
                        <div className="absolute inset-0 z-50 flex flex-col items-center justify-center bg-black/60 backdrop-blur-sm rounded-xl">
                            <div className="animate-spin rounded-full h-12 w-12 border-b-2 border-amber-500 mb-4"></div>
                            <h3 className="text-xl font-bold text-white mb-2">{t('waitingForOpponent')}</h3>
                            <div className="bg-stone-900/80 rounded-2xl p-6 max-w-sm">
                                <p className="text-stone-400 text-sm mb-3 text-center">{t('shareRoomCode')}</p>
                                <div
                                    onClick={handleCopyRoomCode}
                                    className="bg-stone-800 rounded-xl p-3 mb-4 cursor-pointer hover:bg-stone-700 transition-colors"
                                >
                                    <p className="text-amber-500 font-mono font-bold text-2xl text-center select-all">
                                        {roomId}
                                    </p>
                                </div>
                                <div className="flex gap-2">
                                    <button
                                        onClick={handleCopyRoomCode}
                                        className="flex-1 flex items-center justify-center gap-2 px-4 py-2 bg-stone-800 hover:bg-stone-700 rounded-xl text-white font-bold transition-colors"
                                    >
                                        <Copy size={16} />
                                        {copySuccess ? t('copied') : t('copyCode')}
                                    </button>
                                    <button
                                        onClick={handleShareGame}
                                        className="flex-1 flex items-center justify-center gap-2 px-4 py-2 bg-amber-500 hover:bg-amber-600 rounded-xl text-white font-bold transition-colors"
                                    >
                                        <Share2 size={16} />
                                        {t('share')}
                                    </button>
                                </div>
                            </div>
                        </div>
                    )}

                    {pendingPromotion && (() => {
                        const pawnColor = squares[pendingPromotion.from]?.color ?? currentTurn;
                        return (
                            <div
                                className="absolute inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm rounded-xl p-2"
                                role="dialog"
                                aria-modal="true"
                                aria-label={t('promoteTitle')}
                            >
                                <div className="bg-stone-900/95 rounded-2xl p-4 sm:p-6 max-w-full text-center border border-amber-500/30 shadow-2xl">
                                    <h3 className="text-lg font-black text-white mb-1">{t('promoteTitle')}</h3>
                                    <p className="text-stone-400 text-xs mb-4">{t('promoteHint')}</p>
                                    <div className="flex flex-wrap items-center justify-center gap-2 mb-4">
                                        {getPromotionChoices(game.getBoard(), activeProject.customPieces).map(choice => (
                                            <button
                                                key={choice.value}
                                                type="button"
                                                onClick={() => confirmPromotion(choice)}
                                                aria-label={choice.custom ? choice.name : t(choice.type as 'queen')}
                                                title={choice.custom ? choice.name : t(choice.type as 'queen')}
                                                className="w-16 h-16 flex items-center justify-center rounded-xl bg-stone-800 hover:bg-amber-500/30 border border-stone-700 hover:border-amber-500 transition-colors"
                                            >
                                                <PieceRenderer
                                                    type={choice.type}
                                                    color={pawnColor}
                                                    size={48}
                                                    hasLogic={choice.custom}
                                                    pixels={choice.custom ? (pawnColor === 'white' ? choice.definition?.pixelsWhite : choice.definition?.pixelsBlack) : undefined}
                                                    image={choice.custom ? (pawnColor === 'white' ? choice.definition?.imageWhite : choice.definition?.imageBlack) : undefined}
                                                />
                                            </button>
                                        ))}
                                    </div>
                                    <button
                                        type="button"
                                        onClick={() => setPendingPromotion(null)}
                                        className="px-4 py-2 text-sm font-bold text-stone-300 hover:text-white rounded-xl bg-stone-800 hover:bg-stone-700 transition-colors"
                                    >
                                        {t('cancel')}
                                    </button>
                                </div>
                            </div>
                        );
                    })()}

                    <DndContext
                        sensors={sensors}
                        onDragStart={handleDragStart}
                        onDragEnd={handleDragEnd}
                        measuring={{
                            droppable: {
                                strategy: MeasuringStrategy.WhileDragging,
                            },
                        }}
                    >
                        <div className="relative shadow-2xl rounded-xl border-8 border-stone-800 bg-stone-800 shadow-stone-950/50 overflow-visible transition-all duration-300"
                            style={{ transform: `scale(${zoom})` }}>

                            {/* Hex Board Renderer */}
                            {gridType === 'hex' ? (
                                <HexPlayBoardRenderer
                                    board={board}
                                    squares={squares}
                                    rows={bH}
                                    cols={bW}
                                    activeSquareKeys={hexActiveSquareKeys}
                                    selectedSquare={selectedSquare}
                                    highlightedSquares={highlightedSquares}
                                    activeEffects={activeEffects}
                                    currentTurn={currentTurn}
                                    myColor={myColor}
                                    isOnline={isOnline}
                                    waitingForOpponent={waitingForOpponent}
                                    validationEnabled={validationEnabled}
                                    onSquareClick={handleSquareClick}
                                    onRightClick={handleRightClick}
                                    onHover={(p: Square) => setHoveredSquare(p)}
                                    onHoverLeave={() => setHoveredSquare(null)}
                                    onEffectComplete={handleEffectComplete}
                                />
                            ) : (
                                /* Square Board Renderer */
                                <div
                                    className="grid"
                                    style={{
                                        gridTemplateColumns: `repeat(${bW}, 1fr)`,
                                        gridTemplateRows: `repeat(${bH}, 1fr)`,
                                        zIndex: 20,
                                        position: 'relative',
                                        width: 'min(560px, 85vw)',
                                        aspectRatio: `${bW} / ${bH}`,
                                        backgroundColor: '#292524',
                                    }}
                                >
                                    {ranks.map((rank, rIdx) => (
                                        files.map((file, fIdx) => {
                                            const pos = `${file}${rank}` as Square;
                                            const isWhite = (rIdx + fIdx) % 2 === 0;

                                            if (!board || !board.isActive(pos)) {
                                                return <div key={pos} className="aspect-square bg-transparent" />;
                                            }

                                            // Determine if it's my turn to allow interaction
                                            const piece = squares[pos];
                                            const pieceOwner = piece?.color === currentTurn;
                                            const canInteract = isOnline ? !waitingForOpponent : (!waitingForOpponent && (!validationEnabled || piece?.color === currentTurn));

                                            return (
                                                <BoardSquare
                                                    key={pos}
                                                    pos={pos}
                                                    isWhite={isWhite}
                                                    piece={squares[pos]}
                                                    size={70}
                                                    onSelect={handleSquareClick}
                                                    onContextMenu={handleRightClick}
                                                    isSelected={selectedSquare === pos}
                                                    amIAtTurn={canInteract}
                                                    effects={activeEffects.filter(e => e.position === pos
                                                        // Online, only the asking piece's owner sees its question
                                                        && !(isOnline && e.type === 'ask-user' && e.params?.color !== myColor))}
                                                    onEffectComplete={handleEffectComplete}
                                                    onAskAnswer={handleAskAnswer}
                                                    isHighlighted={highlightedSquares.has(pos)}
                                                    isCapture={highlightedSquares.has(pos) && !!squares[pos]}
                                                    onHover={(p: Square) => setHoveredSquare(p)}
                                                    onHoverLeave={() => setHoveredSquare(null)}
                                                />
                                            );
                                        })
                                    ))}
                                </div>
                            )}

                            {/* P1a: Piece Hover Tooltip */}
                            <AnimatePresence>
                                {showPieceInfo && hoveredSquare && squares[hoveredSquare] && (
                                    <PieceTooltip
                                        key={hoveredSquare}
                                        piece={squares[hoveredSquare]!}
                                        boardRef={boardContainerRef}
                                    />
                                )}
                            </AnimatePresence>
                        </div>

                        <DragOverlay>
                            {activePiece ? (
                                <div className="opacity-80 scale-110 flex items-center justify-center pointer-events-none" style={{ width: 70 * zoom, height: 70 * zoom }}>
                                    <PieceRenderer
                                        type={activePiece.type}
                                        color={activePiece.color}
                                        size={70 * zoom}
                                        pixels={(activePiece as any).isCustom ? (activePiece.color === 'white' ? (activePiece as any).pixelsWhite : (activePiece as any).pixelsBlack) : undefined}
                                        image={(activePiece as any).image}
                                    />
                                </div>
                            ) : null}
                        </DragOverlay>
                    </DndContext>

                    <div className="mt-6 flex items-center gap-4">
                        {!isOnline && (
                            <>
                                <button
                                    onClick={handleUndo}
                                    className="flex items-center gap-2 px-4 py-2 bg-stone-200 dark:bg-stone-800 hover:bg-stone-300 dark:hover:bg-stone-700 rounded-xl font-bold transition-colors text-white"
                                >
                                    <Undo2 size={18} /> {t('undo')}
                                </button>
                                <button
                                    onClick={handleReset}
                                    className="flex items-center gap-2 px-4 py-2 bg-red-500/10 text-red-500 hover:bg-red-500 hover:text-white rounded-xl font-bold transition-all"
                                >
                                    <RefreshCw size={18} /> {t('reset')}
                                </button>
                            </>
                        )}
                        {isOnline && (
                            <div className="px-4 py-2 bg-stone-800 rounded-xl text-stone-400 font-bold text-sm">
                                {myColor
                                    ? <>{t('playingAs')}: <span className={myColor === 'white' ? 'text-white' : 'text-stone-500'}>{t(myColor)}</span></>
                                    : t('spectating')}
                            </div>
                        )}
                    </div>
                </div>

                {/* Sidebar Area */}
                <div className="w-full lg:w-80 flex flex-col gap-6 h-full justify-center">

                    {/* Engine Toggle Card - Local Play Only */}
                    {!isOnline && (
                        <EngineToggleCard
                            enabled={engineEnabled}
                            color={engineColor}
                            onToggle={() => setEngineEnabled(!engineEnabled)}
                            onColorChange={setEngineColor}
                        />
                    )}

                    {/* Controls Card */}
                    <div className="bg-white dark:bg-stone-900 rounded-3xl p-6 shadow-xl border border-stone-200 dark:border-stone-800 space-y-6">
                        <div className="flex items-center gap-3 border-b border-stone-100 dark:border-white/10 pb-4">
                            <div className="p-2 bg-amber-500 rounded-xl text-white">
                                <Play size={20} fill="currentColor" />
                            </div>
                            <div>
                                <h2 className="text-lg font-black uppercase tracking-tight leading-none text-stone-900 dark:text-white">
                                    {isOnline ? t('onlineMatch') : t('play')}
                                </h2>
                                <p className="text-[10px] font-bold text-stone-400 uppercase tracking-widest mt-1">
                                    {isOnline ? t('multiplayer') : t('playAgainstYourself')}
                                </p>
                            </div>
                        </div>

                        {/* Validation Toggle */}
                        <div className="flex items-center justify-between">
                            <span id="play-validation-label" className="text-sm font-bold text-stone-600 dark:text-stone-400">{t('moveValidation')}</span>
                            <button
                                type="button"
                                role="switch"
                                aria-checked={validationEnabled}
                                aria-labelledby="play-validation-label"
                                onClick={() => setValidationEnabled(!validationEnabled)}
                                className={`w-12 h-7 rounded-full transition-colors relative ${validationEnabled ? 'bg-green-500' : 'bg-stone-300 dark:bg-stone-700'}`}
                            >
                                <div className={`absolute top-1 left-1 w-5 h-5 bg-white rounded-full shadow-sm transition-transform ${validationEnabled ? 'translate-x-5' : 'translate-x-0'}`} />
                            </button>
                        </div>

                        {/* Show Piece Info Toggle */}
                        <div className="flex items-center justify-between">
                            <div className="flex items-center gap-2">
                                <Eye size={14} className="text-stone-400" />
                                <span id="play-pieceinfo-label" className="text-sm font-bold text-stone-600 dark:text-stone-400">{t('pieceInfoOnHover')}</span>
                            </div>
                            <button
                                type="button"
                                role="switch"
                                aria-checked={showPieceInfo}
                                aria-labelledby="play-pieceinfo-label"
                                onClick={() => setShowPieceInfo(!showPieceInfo)}
                                className={`w-12 h-7 rounded-full transition-colors relative ${showPieceInfo ? 'bg-green-500' : 'bg-stone-300 dark:bg-stone-700'}`}
                            >
                                <div className={`absolute top-1 left-1 w-5 h-5 bg-white rounded-full shadow-sm transition-transform ${showPieceInfo ? 'translate-x-5' : 'translate-x-0'}`} />
                            </button>
                        </div>

                        {/* Zoom Controls */}
                        <div className="space-y-2">
                            <div className="flex items-center justify-between">
                                <span className="text-xs font-bold text-stone-400 uppercase tracking-wider">{t('zoom')}</span>
                                <span className="text-xs font-black tabular-nums text-stone-900 dark:text-white">{Math.round(zoom * 100)}%</span>
                            </div>
                            <div className="flex items-center gap-2 bg-stone-100 dark:bg-stone-800 rounded-xl p-1">
                                <button type="button" aria-label={`${t('zoom')} -`} onClick={() => setZoom(z => Math.max(0.4, z - 0.1))} className="flex-1 p-2 hover:bg-white dark:hover:bg-white/10 rounded-lg transition-colors text-stone-500 dark:text-stone-400">
                                    <Minus size={16} className="mx-auto" />
                                </button>
                                <div className="w-px h-4 bg-stone-300 dark:bg-stone-700" />
                                <button type="button" aria-label={`${t('zoom')} +`} onClick={() => setZoom(z => Math.min(2.0, z + 0.1))} className="flex-1 p-2 hover:bg-white dark:hover:bg-white/10 rounded-lg transition-colors text-stone-500 dark:text-stone-400">
                                    <Plus size={16} className="mx-auto" />
                                </button>
                            </div>
                        </div>

                        {!isOnline && (
                            <div className="border-t border-stone-200 dark:border-white/10 pt-4 flex gap-2">
                                <button
                                    onClick={handleReset}
                                    className="flex-1 py-3 bg-red-500/10 text-red-500 hover:bg-red-500 hover:text-white rounded-xl font-bold text-xs uppercase tracking-wider transition-all"
                                >
                                    {t('reset')}
                                </button>
                                <button
                                    onClick={handleUndo}
                                    className="flex-1 py-3 bg-stone-100 dark:bg-stone-800 text-stone-600 dark:text-stone-400 hover:bg-stone-200 dark:hover:bg-stone-700 rounded-xl font-bold text-xs uppercase tracking-wider transition-all"
                                >
                                    {t('undo')}
                                </button>
                            </div>
                        )}
                    </div>

                    {/* Move History */}
                    <div className="flex-1 bg-white dark:bg-stone-900 rounded-3xl shadow-xl border border-stone-200 dark:border-stone-800 flex flex-col overflow-hidden max-h-[400px]">
                        <div className="p-4 border-b border-stone-200 dark:border-white/10 bg-stone-50 dark:bg-stone-950/30 flex items-center justify-between">
                            <span className="text-xs font-black uppercase tracking-widest text-stone-500">{t('moves')} ({moveHistory.length})</span>
                            <div className="flex gap-1">
                                <button
                                    type="button"
                                    aria-label={t('previousMove')}
                                    disabled={viewIndex === 0}
                                    onClick={() => jumpToSnapshot(viewIndex - 1)}
                                    className="p-1.5 hover:bg-stone-200 dark:hover:bg-white/10 rounded-lg disabled:opacity-30 transition-colors"
                                >
                                    <ChevronLeft size={16} />
                                </button>
                                <button
                                    type="button"
                                    aria-label={t('nextMove')}
                                    disabled={viewIndex === historySnapshots.length - 1}
                                    onClick={() => jumpToSnapshot(viewIndex + 1)}
                                    className="p-1.5 hover:bg-stone-200 dark:hover:bg-white/10 rounded-lg disabled:opacity-30 transition-colors"
                                >
                                    <ChevronRight size={16} />
                                </button>
                                <button
                                    type="button"
                                    aria-label={t('latestMove')}
                                    disabled={viewIndex === historySnapshots.length - 1}
                                    onClick={() => jumpToSnapshot(historySnapshots.length - 1)}
                                    className="p-1.5 hover:bg-stone-200 dark:hover:bg-white/10 rounded-lg disabled:opacity-30 transition-colors"
                                >
                                    <ChevronsRight size={16} />
                                </button>
                            </div>
                        </div>
                        <div className="flex-1 overflow-y-auto p-2 scrollbar-thin">
                            <div className="grid grid-cols-2 gap-2">
                                {moveHistory.map((move, i) => (
                                    <button
                                        key={i}
                                        onClick={() => jumpToSnapshot(i + 1)}
                                        className={`px-3 py-2 text-xs font-bold rounded-lg text-left transition-colors ${viewIndex === (i + 1) ? 'bg-amber-500 text-white' : 'bg-stone-100 dark:bg-white/5 hover:bg-stone-200 dark:hover:bg-white/10 text-stone-600 dark:text-stone-400'}`}
                                    >
                                        <span className={`mr-2 ${viewIndex === (i + 1) ? 'text-white/60' : 'text-stone-400 dark:text-stone-600'}`}>{Math.floor(i / 2) + 1}.</span>
                                        {move}
                                    </button>
                                ))}
                                {moveHistory.length === 0 && (
                                    <div className="col-span-2 text-center py-4 text-stone-400 text-xs italic">
                                        {t('noMovesYet')}
                                    </div>
                                )}
                            </div>
                        </div>
                    </div>

                </div>
            </div>
        </div>
    );
}