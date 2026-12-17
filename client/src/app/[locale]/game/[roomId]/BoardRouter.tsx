"use client";
import React, { useState, useEffect, useMemo, useRef } from 'react';
import { useSocket, useSocketConnection } from '@/context/SocketContext';
import { useTranslations } from 'next-intl';

import Board from '../Board';
import PlayBoard from '@/components/game/PlayBoard';

const DEFAULT_STANDARD_PROJECT = {
    id: 'local-hotseat',
    userId: 'guest',
    name: 'Standard Chess',
    description: 'Local hotseat game',
    isStarred: false,
    createdAt: new Date(),
    updatedAt: new Date(),
    rows: 8, cols: 8,
    gridType: 'square' as const,
    activeSquares: [
        'a1','b1','c1','d1','e1','f1','g1','h1',
        'a2','b2','c2','d2','e2','f2','g2','h2',
        'a3','b3','c3','d3','e3','f3','g3','h3',
        'a4','b4','c4','d4','e4','f4','g4','h4',
        'a5','b5','c5','d5','e5','f5','g5','h5',
        'a6','b6','c6','d6','e6','f6','g6','h6',
        'a7','b7','c7','d7','e7','f7','g7','h7',
        'a8','b8','c8','d8','e8','f8','g8','h8',
    ],
    placedPieces: {
        'a1': { type: 'rook', color: 'white' },
        'b1': { type: 'knight', color: 'white' },
        'c1': { type: 'bishop', color: 'white' },
        'd1': { type: 'queen', color: 'white' },
        'e1': { type: 'king', color: 'white' },
        'f1': { type: 'bishop', color: 'white' },
        'g1': { type: 'knight', color: 'white' },
        'h1': { type: 'rook', color: 'white' },
        'a2': { type: 'pawn', color: 'white' },
        'b2': { type: 'pawn', color: 'white' },
        'c2': { type: 'pawn', color: 'white' },
        'd2': { type: 'pawn', color: 'white' },
        'e2': { type: 'pawn', color: 'white' },
        'f2': { type: 'pawn', color: 'white' },
        'g2': { type: 'pawn', color: 'white' },
        'h2': { type: 'pawn', color: 'white' },
        'a7': { type: 'pawn', color: 'black' },
        'b7': { type: 'pawn', color: 'black' },
        'c7': { type: 'pawn', color: 'black' },
        'd7': { type: 'pawn', color: 'black' },
        'e7': { type: 'pawn', color: 'black' },
        'f7': { type: 'pawn', color: 'black' },
        'g7': { type: 'pawn', color: 'black' },
        'h7': { type: 'pawn', color: 'black' },
        'a8': { type: 'rook', color: 'black' },
        'b8': { type: 'knight', color: 'black' },
        'c8': { type: 'bishop', color: 'black' },
        'd8': { type: 'queen', color: 'black' },
        'e8': { type: 'king', color: 'black' },
        'f8': { type: 'bishop', color: 'black' },
        'g8': { type: 'knight', color: 'black' },
        'h8': { type: 'rook', color: 'black' },
    },
    customPieces: [],
};

interface BoardRouterProps {
    roomId: string;
    mode?: string;
    /** Leaves the room page. Handed to the custom board, whose back button it is. */
    onLeave?: () => void;
    /** The button that leaves the room, drawn over the standard board and while loading */
    leaveButton?: React.ReactNode;
}

// How long one answer to "what kind of room is this?" may take before it is asked again, and how
// often a server that answers "no such room" (maybe because this player is not registered yet) is asked.
const PROBE_TIMEOUT_MS = 5000;
const PROBE_EMPTY_RETRIES = 5;
const PROBE_EMPTY_DELAY_MS = 600;

export default function BoardRouter({ roomId, mode, onLeave, leaveButton }: BoardRouterProps) {
    const t = useTranslations('PlayBoard');
    const socket = useSocket();
    const isConnected = useSocketConnection();
    const resolvedRoomRef = useRef<string | null>(null);
    const [resolved, setResolved] = useState<'loading' | 'custom' | 'standard'>('loading');
    const [customData, setCustomData] = useState<any>(null);
    const [boardState, setBoardState] = useState<any>(null);
    const [initialFen, setInitialFen] = useState<string | null>(null);
    const [initialColor, setInitialColor] = useState<string | null>(null);

    const localProject = useMemo(() => ({
        ...DEFAULT_STANDARD_PROJECT,
        id: `local-${roomId}`,
    }), [roomId]);

    useEffect(() => {
        if (mode === 'local') { setResolved('custom'); return; }
        if (mode === 'create' || mode === 'computer') { setResolved('standard'); return; }
        // The server answers only a player it knows (registered right after connecting). A slow
        // connection must never end up on the standard board by mistake, so nothing is asked
        // before the socket is connected, and a lost or late answer is asked for again.
        if (!socket || !roomId || !isConnected) return;
        // Answered already (this effect runs again after a reconnect): the board stays as it is
        if (resolvedRoomRef.current === roomId) return;

        let cancelled = false;
        let retryTimer: ReturnType<typeof setTimeout> | null = null;
        let emptyAnswers = 0;

        const probe = () => {
            if (cancelled) return;
            socket.timeout(PROBE_TIMEOUT_MS).emit("probe_room", { roomId }, (err: Error | null, response: any) => {
                if (cancelled) return;
                if (err) { probe(); return; } // no answer in time: ask again
                if (response) resolvedRoomRef.current = roomId;
                if (response?.isCustom) {
                    setCustomData(response.customData);
                    setBoardState(response.boardState);
                    setResolved('custom');
                } else if (response) {
                    setInitialFen(response.fen || null);
                    setInitialColor(response.color || null);
                    setResolved('standard');
                } else if (++emptyAnswers <= PROBE_EMPTY_RETRIES) {
                    // "No such room", or this player is not registered yet: give it a moment
                    retryTimer = setTimeout(probe, PROBE_EMPTY_DELAY_MS);
                } else {
                    // The room really does not exist: the standard board shows that and offers to create it
                    resolvedRoomRef.current = roomId;
                    setResolved('standard');
                }
            });
        };
        probe();

        return () => {
            cancelled = true;
            if (retryTimer) clearTimeout(retryTimer);
        };
    }, [socket, isConnected, roomId, mode]);

    if (resolved === 'loading') {
        return (
            <div className="min-h-screen w-full flex items-center justify-center select-none caret-transparent">
                {leaveButton}
                <div className="text-center">
                    <div className="w-16 h-16 border-4 border-amber-500/20 border-t-amber-500 rounded-full animate-spin mx-auto mb-4" />
                    <p className="text-gray-600 dark:text-gray-400">{t('loading')}</p>
                </div>
            </div>
        );
    }

    if (mode === 'local') {
        return <PlayBoard project={localProject} mode="local" onLeave={onLeave} />;
    }

    if (resolved === 'custom') {
        return <PlayBoard roomId={roomId} project={customData} initialBoardState={boardState} mode="online" onLeave={onLeave} />;
    }

    return <>
        {leaveButton}
        <Board initialRoomId={roomId} gameModeVar={mode === 'computer' ? 'computer' : 'online'} mode={mode as any} initialFen={initialFen} initialColor={initialColor} />
    </>;
}
