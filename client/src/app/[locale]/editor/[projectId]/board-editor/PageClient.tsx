'use client';

import { useEffect, useState, useCallback, useMemo, useRef } from 'react';
import { useAuth } from '@/context/AuthContext';
import { useRouter } from '@/i18n/navigation';
import { useTranslations } from 'next-intl';
import { Project } from '@/types/Project';
import { useProject } from '@/hooks/useProject';
import { Loader2, ArrowLeft } from 'lucide-react';
import Link from 'next/link';
import BoardEditor from '@/components/editor/BoardEditor';
import BottomPiecePanel from '@/components/editor/BottomPiecePanel';
import { useAIToolRegistration } from '@/hooks/useAIToolRegistration';
import { useTutorialOptional } from '@/components/tutorial';

import { EditMode } from '@/types/editor';
import { getStandardChessPieces } from '@/lib/standard-chess';
import { trimToActiveSquares, removePiecesOnSquares } from '@/lib/boardResize';
import { HexGrid } from '@/lib/grid/HexGrid';
import { SquareGrid } from '@/lib/grid/SquareGrid';

interface PageClientProps {
    projectId: string;
}

export default function PageClient({ projectId }: PageClientProps) {
    const t = useTranslations('Editor.Board');
    const { user, loading: authLoading } = useAuth();
    const router = useRouter();
    const [editMode, setEditMode] = useState<EditMode>('shape');
    const [selectedPiece, setSelectedPiece] = useState<{ type: string, color: string, movement?: 'run' | 'jump' }>({ type: 'Pawn', color: 'white' });
    const [boardStyle, setBoardStyle] = useState('v3');
    const [boardKey, setBoardKey] = useState(0);
    const tutorial = useTutorialOptional();
    const prevDimsRef = useRef({ rows: 0, cols: 0 });
    const prevWhiteCountRef = useRef(0);
    const prevBlackCountRef = useRef(0);

    const { project, loading, saveBoard, saveProject } = useProject(projectId);

    // Initialize prev refs once project loads
    if (project && prevDimsRef.current.rows === 0) {
        const placed = Object.values(project.placedPieces || {});
        prevDimsRef.current = { rows: project.rows, cols: project.cols };
        prevWhiteCountRef.current = placed.filter(p => p.color === 'white').length;
        prevBlackCountRef.current = placed.filter(p => p.color === 'black').length;
    }

    // Transform project.customPieces into the format expected by BoardEditor
    const customCollection = useMemo(() => {
        if (!project?.customPieces) return {};
        const collection: Record<string, any> = {};
        project.customPieces.forEach((p) => {
            collection[`${p.id}_white`] = {
                name: p.name,
                color: 'white',
                pixels: p.pixelsWhite,
                image: p.imageWhite, // Add image for white
                moves: p.moves || [],
                logic: p.logic || [],
                originalId: p.id
            };
            collection[`${p.id}_black`] = {
                name: p.name,
                color: 'black',
                pixels: p.pixelsBlack,
                image: p.imageBlack, // Add image for black
                moves: p.moves || [],
                logic: p.logic || [],
                originalId: p.id
            };
        });
        return collection;
    }, [project?.customPieces]);

    const handleGenerateBoardData = useCallback(async (rows: number, cols: number, activeSquares: Set<string>, placedPieces: Record<string, { type: string; color: string }>, gridType: 'square' | 'hex', squareLogic?: Record<string, any>) => {
        if (squareLogic) {
            // Resizing moved/trimmed the per-square logic as well, so it has to be stored with the board
            await saveProject({
                rows,
                cols,
                gridType,
                activeSquares: Array.from(activeSquares),
                placedPieces: placedPieces as any,
                squareLogic
            });
        } else {
            await saveBoard({
                rows,
                cols,
                gridType,
                activeSquares: Array.from(activeSquares),
                placedPieces: placedPieces as any
            });
        }

        if (!tutorial) return;

        const stepIndex = tutorial.state.currentStepIndex;
        const placed = Object.values(placedPieces);
        const whiteCount = placed.filter(p => p.color === 'white').length;
        const blackCount = placed.filter(p => p.color === 'black').length;

        // Step 0 (resize-board): detect board dimension change
        if (stepIndex === 0 && prevDimsRef.current.rows > 0 && (rows !== prevDimsRef.current.rows || cols !== prevDimsRef.current.cols)) {
            tutorial.goNext();
        }
        // Step 1 (place-white): detect first white piece placed
        if (stepIndex === 1 && whiteCount > prevWhiteCountRef.current) {
            tutorial.goNext();
        }
        // Step 3 (place-black): detect first black piece placed
        if (stepIndex === 3 && blackCount > prevBlackCountRef.current) {
            tutorial.goNext();
        }

        prevDimsRef.current = { rows, cols };
        prevWhiteCountRef.current = whiteCount;
        prevBlackCountRef.current = blackCount;
    }, [saveBoard, saveProject, tutorial]);

    // ─── AI Tool Registration ───
    // Every tool builds its change from the newest project (saveProject runs the updater when its
    // turn in the save queue comes), so tool calls that arrive back to back do not overwrite each other.
    const boardToolHandlers = useMemo(() => ({
        resize_board: async (args: Record<string, any>) => {
            const rows = Math.max(1, Math.min(20, args.rows));
            const cols = Math.max(1, Math.min(20, args.cols));
            await saveProject(cur => {
                // Generate all squares for the new dimensions
                const squares: string[] = cur.gridType === 'hex'
                    ? new HexGrid().generateInitialGrid(rows, cols).map(c => new HexGrid().coordToString(c))
                    : new SquareGrid().generateInitialGrid(rows, cols).map(c => new SquareGrid().coordToString(c));
                // Pieces and square logic on squares that no longer exist go away with them
                const trimmed = trimToActiveSquares(cur.placedPieces || {}, cur.squareLogic || {}, new Set(squares));
                return { rows, cols, activeSquares: squares, placedPieces: trimmed.placedPieces, squareLogic: trimmed.squareLogic };
            });
            setBoardKey(k => k + 1);
            return JSON.stringify({ success: true, rows, cols });
        },
        set_grid_type: async (args: Record<string, any>) => {
            await saveProject({ gridType: args.gridType });
            setBoardKey(k => k + 1);
            return JSON.stringify({ success: true, gridType: args.gridType });
        },
        enable_squares: async (args: Record<string, any>) => {
            let count = 0;
            await saveProject(cur => {
                const current = new Set(cur.activeSquares);
                (args.squares as string[]).forEach(s => current.add(s));
                count = current.size;
                return { activeSquares: Array.from(current) };
            });
            setBoardKey(k => k + 1);
            return JSON.stringify({ success: true, count });
        },
        disable_squares: async (args: Record<string, any>) => {
            let count = 0;
            await saveProject(cur => {
                const current = new Set(cur.activeSquares);
                (args.squares as string[]).forEach(s => current.delete(s));
                count = current.size;
                // A piece cannot stay on a square that is switched off
                return { activeSquares: Array.from(current), placedPieces: removePiecesOnSquares(cur.placedPieces || {}, args.squares as string[]) };
            });
            setBoardKey(k => k + 1);
            return JSON.stringify({ success: true, count });
        },
        set_all_active_squares: async (args: Record<string, any>) => {
            await saveProject(cur => {
                const trimmed = trimToActiveSquares(cur.placedPieces || {}, cur.squareLogic || {}, new Set<string>(args.squares));
                // Pieces on squares that are not in the new list are removed; logic is kept like when disabling by hand
                return { activeSquares: args.squares, placedPieces: trimmed.placedPieces };
            });
            setBoardKey(k => k + 1);
            return JSON.stringify({ success: true, count: args.squares.length });
        },
        place_piece: async (args: Record<string, any>) => {
            await saveProject(cur => ({
                placedPieces: {
                    ...cur.placedPieces,
                    [args.square]: { type: args.pieceType, color: args.color, ...(args.movement ? { movement: args.movement } : {}) }
                }
            }));
            setBoardKey(k => k + 1);
            return JSON.stringify({ success: true, square: args.square, piece: args.pieceType });
        },
        remove_piece: async (args: Record<string, any>) => {
            await saveProject(cur => ({ placedPieces: removePiecesOnSquares(cur.placedPieces || {}, [args.square]) }));
            setBoardKey(k => k + 1);
            return JSON.stringify({ success: true });
        },
        clear_all_pieces: async () => {
            await saveProject({ placedPieces: {} });
            setBoardKey(k => k + 1);
            return JSON.stringify({ success: true });
        },
        apply_board_preset: async (args: Record<string, any>) => {
            const preset = args.preset;
            let rows = 8, cols = 8;
            const squares: string[] = [];
            let pieces: Record<string, { type: string; color: string }> = {};

            if (preset === 'small-5x5') { rows = 5; cols = 5; }
            else if (preset === 'large-10x10') { rows = 10; cols = 10; }

            for (let y = 0; y < rows; y++) {
                for (let x = 0; x < cols; x++) {
                    squares.push(`${x},${y}`);
                }
            }

            if (preset === 'standard-chess') pieces = getStandardChessPieces();

            await saveProject(cur => ({
                rows,
                cols,
                activeSquares: squares,
                placedPieces: pieces,
                gridType: 'square',
                squareLogic: trimToActiveSquares(pieces, cur.squareLogic || {}, new Set(squares)).squareLogic
            }));
            setBoardKey(k => k + 1);
            return JSON.stringify({ success: true, preset, rows, cols });
        },
        set_symmetry_mode: async (args: Record<string, any>) => {
            // Symmetry is UI-only state, not persisted
            return JSON.stringify({ success: true, mode: args.mode, note: 'Symmetry mode is a UI editing aid' });
        },
    }), [saveProject]);

    useAIToolRegistration(boardToolHandlers);

    if (authLoading || loading) {
        return (
            <div className="flex items-center justify-center min-h-screen">
                <Loader2 className="w-8 h-8 animate-spin text-accent" />
            </div>
        );
    }

    if (!project) return null;

    return (
        <div className="flex min-h-screen bg-bg">
            <main className="flex-1 overflow-hidden flex flex-col pt-20 relative">
                <Link
                    href={`/editor/${projectId}`}
                    className="absolute top-6 left-8 p-2 text-stone-400 hover:text-stone-900 dark:text-stone-500 dark:hover:text-white transition-colors rounded-lg hover:bg-black/5 dark:hover:bg-white/5 z-50"
                    title={t('backToProject')}
                >
                    <ArrowLeft className="w-6 h-6" />
                </Link>
                <BoardEditor
                    key={boardKey}
                    editMode={editMode}
                    selectedPiece={selectedPiece}
                    boardStyle={boardStyle}
                    generateBoardData={handleGenerateBoardData}
                    customCollection={customCollection}
                    onDeselect={() => {
                        setEditMode('shape');
                        setSelectedPiece({ type: 'Pawn', color: 'white' });
                    }}
                    initialData={{
                        rows: project.rows,
                        cols: project.cols,
                        gridType: project.gridType || 'square',
                        activeSquares: project.activeSquares,
                        placedPieces: project.placedPieces,
                        squareLogic: project.squareLogic
                    }}
                />
            </main>

            <BottomPiecePanel
                project={project}
                onSelectPiece={(piece) => {
                    if (piece.type === '') {
                        setEditMode('shape');
                        setSelectedPiece({ type: 'Pawn', color: 'white' });
                    } else {
                        setEditMode('pieces');
                        setSelectedPiece(piece);
                    }
                }}
                selectedPiece={editMode === 'pieces' ? selectedPiece : null}
                onColorChange={(color) => {
                    if (color === 'black' && tutorial?.state.currentStepIndex === 2) {
                        tutorial.goNext();
                    }
                }}
            />
        </div>
    );
}
