'use client';

import { useEffect, useState, useCallback, useRef, useMemo } from 'react';
import { useAuth } from '@/context/AuthContext';
import { useRouter } from '@/i18n/navigation';
import { useTranslations, useLocale } from 'next-intl';
import { Project } from '@/types/Project';
import { useProject } from '@/hooks/useProject';
import { CustomPiece } from '@/types/firestore';
import { Loader2, Palette, ArrowLeft, Move } from 'lucide-react';
import Link from 'next/link';

import PieceEditorSidebar from '@/components/editor/PieceEditorSidebar';
import PixelCanvas from '@/components/editor/PixelCanvas';
import VisualMoveEditor from '@/components/editor/VisualMoveEditor';
import PieceTestBoard from '@/components/editor/PieceTestBoard';
import { invertLightness } from '@/lib/colors';
import { useAIToolRegistration } from '@/hooks/useAIToolRegistration';
import { getPresetRules } from '@/lib/standardPiecePresets';
import { useTutorialOptional } from '@/components/tutorial';
import { v4 as uuidv4 } from 'uuid';
import MoveNotationPage from '@/components/editor/MoveNotation';
import { toast } from 'sonner';
import { removePlacedCopies, patchPieceInList, fitWithin } from './pieceHelpers';

export type EditMode = 'design' | 'moves';

const MAX_UPLOAD_BYTES = 5 * 1024 * 1024;
const IMAGE_SIZES = [256, 192, 128, 96];
const MAX_STORED_IMAGE_CHARS = 400_000;

/** Loads the file, scales it to fit IMAGE_SIZES[0] (smaller if the result is still too big). Null if it never gets small enough. */
async function downscaleImage(file: File): Promise<string | null> {
    const url = URL.createObjectURL(file);
    try {
        const img = await new Promise<HTMLImageElement>((resolve, reject) => {
            const el = new window.Image();
            el.onload = () => resolve(el);
            el.onerror = () => reject(new Error('Could not read image'));
            el.src = url;
        });
        const naturalWidth = img.naturalWidth || IMAGE_SIZES[0];
        const naturalHeight = img.naturalHeight || IMAGE_SIZES[0];
        for (const max of IMAGE_SIZES) {
            const { width, height } = fitWithin(naturalWidth, naturalHeight, max);
            const canvas = document.createElement('canvas');
            canvas.width = width;
            canvas.height = height;
            const ctx = canvas.getContext('2d');
            if (!ctx) return null;
            ctx.drawImage(img, 0, 0, width, height);
            const out = canvas.toDataURL('image/png');
            if (out.length <= MAX_STORED_IMAGE_CHARS) return out;
        }
        return null;
    } finally {
        URL.revokeObjectURL(url);
    }
}

interface PageClientProps {
    projectId: string;
}

export default function PageClient({ projectId }: PageClientProps) {
    const t = useTranslations('Editor.Piece');
    const { user, loading: authLoading } = useAuth();
    const router = useRouter();
    const locale = useLocale();
    const tutorial = useTutorialOptional();

    const {
        project,
        loading,
        saveProject,
        isSaving,
        isGuest
    } = useProject(projectId);

    const [selectedPieceId, setSelectedPieceId] = useState<string | null>(null);
    const [mode, setMode] = useState<'design' | 'moves'>('design');
    const [showTestBoard, setShowTestBoard] = useState(false);

    const [saveStatus, setSaveStatus] = useState<'idle' | 'success' | 'error'>('idle');

    // Editor state for the CURRENTLY selected piece
    const [currentName, setCurrentName] = useState('New Piece');
    const [editingColor, setEditingColor] = useState<'white' | 'black'>('white');
    const [currentPixelsWhite, setCurrentPixelsWhite] = useState<string[][]>(
        Array(64).fill(null).map(() => Array(64).fill('transparent'))
    );
    const [currentPixelsBlack, setCurrentPixelsBlack] = useState<string[][]>(
        Array(64).fill(null).map(() => Array(64).fill('transparent'))
    );
    const [currentImageWhite, setCurrentImageWhite] = useState<string | undefined>(undefined);
    const [currentImageBlack, setCurrentImageBlack] = useState<string | undefined>(undefined);
    const [currentMoves, setCurrentMoves] = useState<any[]>([]);
    const [currentVariables, setCurrentVariables] = useState<{ id: string, name: string }[]>([]);

    // History for undo/redo
    const [history, setHistory] = useState<any[]>([]);
    const [historyIndex, setHistoryIndex] = useState(-1);
    const gridSize = 64;
    const SAVE_DEBOUNCE_MS = 1500;
    const lastSavedDataRef = useRef(JSON.stringify({ name: currentName, variables: currentVariables }));

    // Latest values for the AI tool handlers, which can run between two renders.
    const selectedPieceIdRef = useRef<string | null>(null);
    selectedPieceIdRef.current = selectedPieceId;
    const editingColorRef = useRef(editingColor);
    editingColorRef.current = editingColor;

    const searchParams = typeof window !== 'undefined' ? new URLSearchParams(window.location.search) : null;
    const initialPieceId = searchParams?.get('pieceId');

    const selectPiece = useCallback((pieceId: string, optionalPieces?: CustomPiece[]) => {
        const targetPieces = optionalPieces || project?.customPieces || [];
        const piece = targetPieces.find(p => p.id === pieceId || p.name === pieceId);
        if (piece) {
            selectedPieceIdRef.current = piece.id || piece.name;
            setSelectedPieceId(piece.id || piece.name);
            setCurrentName(piece.name);
            setCurrentPixelsWhite(piece.pixelsWhite);
            setCurrentPixelsBlack(piece.pixelsBlack);
            setCurrentImageWhite(piece.imageWhite);
            setCurrentImageBlack(piece.imageBlack);
            setCurrentMoves(piece.moves || []);
            setCurrentVariables(piece.variables || []);
            lastSavedDataRef.current = JSON.stringify({ name: piece.name, variables: piece.variables || [] });
            setHistory([JSON.parse(JSON.stringify(editingColor === 'white' ? piece.pixelsWhite : piece.pixelsBlack))]);
            setHistoryIndex(0);
        }
    }, [project, editingColor]);

    // Initial piece selection
    // Note: We use a separate state to track if we've done the initial selection to avoid re-selecting when project updates
    const [hasSelectedInitial, setHasSelectedInitial] = useState(false);

    useEffect(() => {
        if (!loading && project && !hasSelectedInitial) {
            const pieces = project.customPieces || [];
            if (pieces.length > 0) {
                const targetPiece = initialPieceId
                    ? (pieces.find(p => p.id === initialPieceId || p.name === initialPieceId) || pieces[0])
                    : pieces[0];
                selectPiece(targetPiece.id || targetPiece.name, pieces);
                setHasSelectedInitial(true);
            } else if (!isSaving) {
                // If no pieces, create a starter piece
                createNewPiece();
                setHasSelectedInitial(true);
            }
        }
    }, [loading, project, initialPieceId, selectPiece, hasSelectedInitial]);

    useEffect(() => {
        if (!selectedPieceId || !project) return;
        const piece = project.customPieces.find(p => p.id === selectedPieceId);
        if (piece) {
            const pixels = editingColor === 'white' ? currentPixelsWhite : currentPixelsBlack;
            setHistory([JSON.parse(JSON.stringify(pixels))]);
            setHistoryIndex(0);
        }
    }, [editingColor, selectedPieceId]);

    const createNewPiece = async () => {
        if (!project) return;

        const newPiece: CustomPiece = {
            id: crypto.randomUUID(),
            projectId: projectId,
            userId: user?.uid || 'guest',
            name: 'New Piece',
            pixelsWhite: Array(64).fill(null).map(() => Array(64).fill('transparent')),
            pixelsBlack: Array(64).fill(null).map(() => Array(64).fill('transparent')),
            moves: [],
            createdAt: new Date(),
            updatedAt: new Date(),
            setId: '' // Legacy
        };

        const success = await saveProject({
            customPieces: [...project.customPieces, newPiece]
        });

        if (success) {
            selectPiece(newPiece.id!, [...project.customPieces, newPiece]);
        }
    };

    const handleSavePiece = async (overrides?: Partial<CustomPiece>, silent: boolean = false) => {
        if (!project || !selectedPieceId) return;
        const targetId = selectedPieceId;
        let found = false;

        // Built from the project as it is when the save runs, so it does not overwrite pieces
        // that were changed in the meantime (for example by the AI assistant).
        const success = await saveProject(current => {
            const { pieces, patched } = patchPieceInList(current.customPieces || [], targetId, () => ({
                name: overrides?.name ?? currentName,
                pixelsWhite: overrides?.pixelsWhite ?? currentPixelsWhite,
                pixelsBlack: overrides?.pixelsBlack ?? currentPixelsBlack,
                imageWhite: overrides?.imageWhite ?? currentImageWhite,
                imageBlack: overrides?.imageBlack ?? currentImageBlack,
                moves: overrides?.moves ?? currentMoves,
                variables: overrides?.variables ?? currentVariables,
            }));
            found = !!patched;
            return { customPieces: pieces };
        });
        if (!found) return;

        if (success && !silent) {
            setSaveStatus('success');
            setTimeout(() => setSaveStatus('idle'), 3000);
        } else if (!success && !silent) {
            setSaveStatus('error');
        }
    };

    const handleSavePieceRef = useRef(handleSavePiece);
    handleSavePieceRef.current = handleSavePiece;

    useEffect(() => {
        if (!project || !selectedPieceId) return;

        const currentData = JSON.stringify({ name: currentName, variables: currentVariables });
        if (currentData === lastSavedDataRef.current) return;

        const timer = setTimeout(async () => {
            lastSavedDataRef.current = currentData;
            await handleSavePieceRef.current({}, true);
        }, SAVE_DEBOUNCE_MS);

        return () => clearTimeout(timer);
    }, [currentName, currentVariables, project, selectedPieceId]);

    // Removes the piece and every copy of it on the board (and the saved board data).
    const removePiece = async (pieceId: string): Promise<boolean> => {
        const out: { removed: CustomPiece | null; remaining: CustomPiece[] } = { removed: null, remaining: [] };
        const success = await saveProject(current => {
            const target = (current.customPieces || []).find(p => p.id === pieceId || p.name === pieceId) || null;
            const remaining = (current.customPieces || []).filter(p => p !== target);
            out.removed = target;
            out.remaining = remaining;
            return {
                customPieces: remaining,
                ...(target ? { placedPieces: removePlacedCopies(current.placedPieces, target, remaining) } : {}),
            };
        });

        if (success && out.removed) {
            const removedId = out.removed.id || out.removed.name;
            if (selectedPieceIdRef.current === removedId || selectedPieceIdRef.current === pieceId) {
                if (out.remaining.length > 0) {
                    selectPiece(out.remaining[0].id || out.remaining[0].name, out.remaining);
                } else {
                    selectedPieceIdRef.current = null;
                    setSelectedPieceId(null);
                }
            }
        }
        return success;
    };

    const handleDeletePiece = async (pieceId: string) => {
        if (!project || !confirm(t('deleteConfirm'))) return;
        await removePiece(pieceId);
    };

    const addToHistory = useCallback((newPixels: string[][]) => {
        setHistory((prev: any[]) => {
            const newHistory = prev.slice(0, historyIndex + 1);
            newHistory.push(JSON.parse(JSON.stringify(newPixels)));
            if (newHistory.length > 50) newHistory.shift();
            return newHistory;
        });
        setHistoryIndex(prev => prev + 1);
    }, [historyIndex]);

    const undo = useCallback(() => {
        if (historyIndex > 0) {
            const prevState = history[historyIndex - 1];
            if (editingColor === 'white') setCurrentPixelsWhite(prevState);
            else setCurrentPixelsBlack(prevState);
            setHistoryIndex((prev: number) => prev - 1);
        }
    }, [historyIndex, history, editingColor]);

    const redo = useCallback(() => {
        if (historyIndex < history.length - 1) {
            const nextState = history[historyIndex + 1];
            if (editingColor === 'white') setCurrentPixelsWhite(nextState);
            else setCurrentPixelsBlack(nextState);
            setHistoryIndex((prev: number) => prev + 1);
        }
    }, [historyIndex, history, editingColor]);

    // Keyboard shortcuts
    useEffect(() => {
        const handleKeyDown = (e: KeyboardEvent) => {
            if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;

            if ((e.ctrlKey || e.metaKey) && e.key === 'z') {
                e.preventDefault();
                undo();
            } else if ((e.ctrlKey || e.metaKey) && e.key === 'y') {
                e.preventDefault();
                redo();
            }
        };

        window.addEventListener('keydown', handleKeyDown);
        return () => window.removeEventListener('keydown', handleKeyDown);
    }, [undo, redo]);

    // Uploaded pictures are scaled down (a piece is shown at a few dozen pixels) so that the
    // project stays small enough to save, also for guests with the browser's storage limit.
    const handleImageUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
        const input = e.target;
        const file = input.files?.[0];
        if (!file) return;

        try {
            if (!file.type.startsWith('image/')) {
                toast.error(t('imageInvalid'));
                return;
            }
            if (file.size > MAX_UPLOAD_BYTES) {
                toast.error(t('imageTooLarge'));
                return;
            }

            const dataUrl = await downscaleImage(file);
            if (!dataUrl) {
                toast.error(t('imageTooLarge'));
                return;
            }

            if (editingColor === 'white') {
                setCurrentImageWhite(dataUrl);
                handleSavePiece({ imageWhite: dataUrl });
            } else {
                setCurrentImageBlack(dataUrl);
                handleSavePiece({ imageBlack: dataUrl });
            }
        } catch {
            toast.error(t('imageInvalid'));
        } finally {
            input.value = ''; // so the same file can be picked again
        }
    };

    // ─── AI Tool Registration ───
    const addToHistoryRef = useRef(addToHistory);
    addToHistoryRef.current = addToHistory;

    const pieceToolHandlers = useMemo(() => {
        const blankPixels = () => Array(64).fill(null).map(() => Array(64).fill('transparent'));

        // Changes one piece, found by its id, on top of the newest project. It does not matter
        // which piece is open in the editor, or whether the piece was only just created.
        const editPiece = async (
            pieceId: string | undefined,
            patch: (piece: CustomPiece) => Partial<CustomPiece>
        ): Promise<{ piece: CustomPiece } | { error: string }> => {
            const id = pieceId || selectedPieceIdRef.current;
            if (!id) return { error: 'Piece not found' };
            const out: { piece: CustomPiece | null } = { piece: null };
            const ok = await saveProject(current => {
                const res = patchPieceInList(current.customPieces || [], id, patch);
                out.piece = res.patched;
                return { customPieces: res.pieces };
            });
            if (!out.piece) return { error: 'Piece not found' };
            if (!ok) return { error: 'Could not save the piece' };

            // When it is the piece on screen, show the change there too.
            const patched = out.piece as CustomPiece;
            const open = selectedPieceIdRef.current;
            if (open && (open === patched.id || open === patched.name)) {
                setCurrentPixelsWhite(patched.pixelsWhite);
                setCurrentPixelsBlack(patched.pixelsBlack);
                setCurrentMoves(patched.moves || []);
            }
            return { piece: patched };
        };

        // Edits the pixels of one color variant. `mutate` gets a copy and may return extra data
        // for the tool result.
        const editPixels = async (
            args: Record<string, any>,
            mutate: (pixels: string[][]) => Record<string, any> | void
        ): Promise<string> => {
            const variant = args.variant;
            if (variant !== 'white' && variant !== 'black') return JSON.stringify({ error: 'variant must be white or black' });
            let extra: Record<string, any> | undefined = undefined;
            const res = await editPiece(args.pieceId, piece => {
                const src = (variant === 'white' ? piece.pixelsWhite : piece.pixelsBlack) || blankPixels();
                const pixels = src.map(r => [...r]);
                extra = mutate(pixels) || undefined;
                return variant === 'white' ? { pixelsWhite: pixels } : { pixelsBlack: pixels };
            });
            if ('error' in res) return JSON.stringify({ error: res.error });
            if (variant === editingColorRef.current) {
                addToHistoryRef.current(variant === 'white' ? res.piece.pixelsWhite : res.piece.pixelsBlack);
            }
            return JSON.stringify({ success: true, ...((extra as Record<string, any> | undefined) || {}) });
        };

        const editMoves = async (args: Record<string, any>, change: (moves: any[]) => any[], extra: Record<string, any> = {}) => {
            const res = await editPiece(args.pieceId, piece => ({ moves: change(piece.moves || []) }));
            if ('error' in res) return JSON.stringify({ error: res.error });
            return JSON.stringify({ success: true, ...extra });
        };

        return {
            create_piece: async (args: Record<string, any>) => {
                if (!project) return JSON.stringify({ error: 'No project' });
                const newPiece: CustomPiece = {
                    id: crypto.randomUUID(),
                    projectId, userId: user?.uid || 'guest', name: args.name,
                    pixelsWhite: blankPixels(),
                    pixelsBlack: blankPixels(),
                    moves: [], createdAt: new Date(), updatedAt: new Date(), setId: ''
                };
                const out: { pieces: CustomPiece[] } = { pieces: [] };
                const ok = await saveProject(current => {
                    out.pieces = [...(current.customPieces || []), newPiece];
                    return { customPieces: out.pieces };
                });
                if (!ok) return JSON.stringify({ error: 'Could not save the piece' });
                selectPiece(newPiece.id!, out.pieces);
                return JSON.stringify({ success: true, pieceId: newPiece.id });
            },
            delete_piece: async (args: Record<string, any>) => {
                if (!project) return JSON.stringify({ error: 'No project' });
                const ok = await removePiece(args.pieceId);
                return JSON.stringify(ok ? { success: true } : { error: 'Could not delete the piece' });
            },
            rename_piece: async (args: Record<string, any>) => {
                if (!project) return JSON.stringify({ error: 'No project' });
                if (selectedPieceIdRef.current === args.pieceId) setCurrentName(args.name);
                const res = await editPiece(args.pieceId, () => ({ name: args.name }));
                return JSON.stringify('error' in res ? { error: res.error } : { success: true });
            },
            set_pixels: async (args: Record<string, any>) => {
                return editPixels(args, pixels => {
                    for (const p of args.pixels || []) {
                        if (p.x >= 0 && p.x < 64 && p.y >= 0 && p.y < 64) {
                            pixels[p.y][p.x] = p.color;
                        }
                    }
                    return { pixelsSet: (args.pixels || []).length };
                });
            },
            draw_rectangle: async (args: Record<string, any>) => {
                const { x1, y1, x2, y2, color, filled } = args;
                return editPixels(args, pixels => {
                    for (let y = Math.max(0, y1); y <= Math.min(63, y2); y++) {
                        for (let x = Math.max(0, x1); x <= Math.min(63, x2); x++) {
                            if (filled || x === x1 || x === x2 || y === y1 || y === y2) {
                                pixels[y][x] = color;
                            }
                        }
                    }
                });
            },
            draw_circle: async (args: Record<string, any>) => {
                const { centerX, centerY, radius, color, filled } = args;
                return editPixels(args, pixels => {
                    for (let y = 0; y < 64; y++) {
                        for (let x = 0; x < 64; x++) {
                            const dist = Math.sqrt((x - centerX) ** 2 + (y - centerY) ** 2);
                            if (filled ? dist <= radius : Math.abs(dist - radius) < 0.8) {
                                pixels[y][x] = color;
                            }
                        }
                    }
                });
            },
            draw_line: async (args: Record<string, any>) => {
                const { x1, y1, x2, y2, color, thickness } = args;
                return editPixels(args, pixels => {
                    const dx = x2 - x1, dy = y2 - y1;
                    const steps = Math.max(Math.abs(dx), Math.abs(dy));
                    for (let i = 0; i <= steps; i++) {
                        const t = steps === 0 ? 0 : i / steps;
                        const cx = Math.round(x1 + dx * t);
                        const cy = Math.round(y1 + dy * t);
                        const half = Math.floor((thickness || 1) / 2);
                        for (let oy = -half; oy <= half; oy++) {
                            for (let ox = -half; ox <= half; ox++) {
                                const px = cx + ox, py = cy + oy;
                                if (px >= 0 && px < 64 && py >= 0 && py < 64) pixels[py][px] = color;
                            }
                        }
                    }
                });
            },
            fill_region: async (args: Record<string, any>) => {
                const { x, y, color } = args;
                if (!(x >= 0 && x < 64 && y >= 0 && y < 64)) return JSON.stringify({ error: 'Out of bounds' });
                return editPixels(args, pixels => {
                    const target = pixels[y][x];
                    if (target === color) return { note: 'Already that color' };
                    const stack: [number, number][] = [[x, y]];
                    const visited = new Set<string>();
                    while (stack.length > 0) {
                        const [cx, cy] = stack.pop()!;
                        const key = `${cx},${cy}`;
                        if (visited.has(key)) continue;
                        if (cx < 0 || cx >= 64 || cy < 0 || cy >= 64) continue;
                        if (pixels[cy][cx] !== target) continue;
                        visited.add(key);
                        pixels[cy][cx] = color;
                        stack.push([cx + 1, cy], [cx - 1, cy], [cx, cy + 1], [cx, cy - 1]);
                    }
                    return { filled: visited.size };
                });
            },
            clear_canvas: async (args: Record<string, any>) => {
                return editPixels(args, pixels => {
                    for (const row of pixels) row.fill('transparent');
                });
            },
            invert_piece_colors: async (args: Record<string, any>) => {
                if (args.source !== 'white' && args.source !== 'black') return JSON.stringify({ error: 'source must be white or black' });
                const res = await editPiece(args.pieceId, piece => {
                    const src = (args.source === 'white' ? piece.pixelsWhite : piece.pixelsBlack) || blankPixels();
                    const inverted = src.map(row => row.map(pixel => invertLightness(pixel)));
                    return args.source === 'white' ? { pixelsBlack: inverted } : { pixelsWhite: inverted };
                });
                return JSON.stringify('error' in res ? { error: res.error } : { success: true });
            },
            load_movement_preset: async (args: Record<string, any>) => {
                const rules = getPresetRules(args.preset);
                if (rules.length === 0) return JSON.stringify({ error: `Unknown preset: ${args.preset}` });
                return editMoves(args, () => rules, { rulesCount: rules.length });
            },
            add_movement_rule: async (args: Record<string, any>) => {
                const ruleId = uuidv4();
                const newRule = {
                    id: ruleId,
                    conditions: (args.conditions || []).map((c: any) => ({ ...c, id: uuidv4() })),
                    result: args.result || 'allow',
                    type: args.type || 'jump'
                };
                return editMoves(args, moves => [...moves, newRule], { ruleId });
            },
            remove_movement_rule: async (args: Record<string, any>) => {
                return editMoves(args, moves => moves.filter((r: any) => r.id !== args.ruleId));
            },
            update_movement_rule: async (args: Record<string, any>) => {
                return editMoves(args, moves => moves.map((r: any) => {
                    if (r.id !== args.ruleId) return r;
                    return {
                        ...r,
                        ...(args.conditions ? { conditions: args.conditions.map((c: any) => ({ ...c, id: c.id || uuidv4() })) } : {}),
                        ...(args.result ? { result: args.result } : {}),
                        ...(args.type ? { type: args.type } : {})
                    };
                }));
            },
            clear_movement_rules: async (args: Record<string, any>) => {
                return editMoves(args, () => []);
            },
        };
    }, [project, user, saveProject, selectPiece, projectId, removePiece]);

    useAIToolRegistration(pieceToolHandlers);

    if (authLoading || loading) {
        return (
            <div className="flex items-center justify-center min-h-screen">
                <Loader2 className="w-8 h-8 animate-spin text-accent" />
            </div>
        );
    }

    if (!project) {
        return null;
    }

    return (
        <div className="relative min-h-screen">
            <div className="pt-24 pb-32 px-4 flex flex-col items-center w-full relative">
                <Link
                    href={`/editor/${projectId}`}
                    className="absolute top-8 left-8 p-2 text-stone-400 hover:text-stone-900 dark:text-stone-500 dark:hover:text-white transition-colors rounded-lg hover:bg-black/5 dark:hover:bg-white/5 z-50 hidden md:flex"
                    title={t('backToProject')}
                >
                    <ArrowLeft className="w-6 h-6" />
                </Link>
                <div className="mb-8 text-center max-w-2xl">
                    <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-amber-400/10 text-amber-500 text-xs font-semibold uppercase tracking-widest mb-4 border border-amber-400/20">
                        <Palette size={14} /> {t('badge')}
                    </div>
                    <h1 className="text-4xl md:text-5xl font-black text-stone-900 dark:text-white mb-4 tracking-tight">
                        {t.rich("title", {
                            accent: chunks => <span className="text-accent underline decoration-wavy decoration-2 underline-offset-4">{chunks}</span>
                        })}
                    </h1>
                    <p className="text-stone-500 dark:text-white/60 text-lg leading-relaxed max-w-lg mx-auto">
                        {project.name} - {t('description')}
                    </p>
                </div>

                {/* Mode Toggle (Design vs Moves) */}
                <div className="w-full max-w-md mb-10">
                    <div className="flex gap-1.5 p-1.5 rounded-2xl bg-white dark:bg-stone-900 border-2 border-amber-500/40 shadow-xl">
                        {([
                            { value: 'design', label: t('design'), Icon: Palette },
                            { value: 'moves', label: t('moves'), Icon: Move },
                        ] as const).map(({ value, label, Icon }) => (
                            <button
                                key={value}
                                type="button"
                                data-tutorial-target={`mode-toggle-${value}`}
                                aria-pressed={mode === value}
                                onClick={() => {
                                    if (value === 'moves') tutorial?.goNext();
                                    setMode(value);
                                }}
                                className={`flex-1 py-4 rounded-xl font-black text-sm uppercase tracking-widest transition-all flex items-center justify-center gap-2.5 ${mode === value
                                    ? 'bg-amber-500 text-white dark:text-bg shadow-md'
                                    : 'text-stone-600 dark:text-white/70 hover:bg-amber-500/10 hover:text-stone-900 dark:hover:text-white'
                                    }`}
                            >
                                <Icon size={18} /> {label}
                            </button>
                        ))}
                    </div>
                </div>

                {mode === 'design' ? (
                    <PixelCanvas
                        gridSize={gridSize}
                        pixels={editingColor === 'white' ? currentPixelsWhite : currentPixelsBlack}
                        image={editingColor === 'white' ? currentImageWhite : currentImageBlack}
                        setPixels={(pixels) => editingColor === 'white' ? setCurrentPixelsWhite(pixels) : setCurrentPixelsBlack(pixels)}
                        commitPixels={(pixels) => {
                            addToHistory(pixels);
                            if (editingColor === 'white') setCurrentPixelsWhite(pixels);
                            else setCurrentPixelsBlack(pixels);
                            handleSavePiece(editingColor === 'white' ? { pixelsWhite: pixels } : { pixelsBlack: pixels }, true);
                        }}
                        selectedPieceId={selectedPieceId || 'new'}
                    />
                ) : (
                    <div className="flex flex-col lg:flex-row gap-8 items-start justify-center max-w-6xl w-full">
                        <div className="flex-1 w-full">
                            {/* <VisualMoveEditor
                                moves={currentMoves}
                                onUpdate={(moves) => {
                                    setCurrentMoves(moves);
                                    handleSavePiece({ moves }, true);
                                }}
                                pieceId={selectedPieceId || undefined}
                                projectId={projectId}
                                variables={currentVariables}
                            /> */}
                            <MoveNotationPage
                                key={selectedPieceId || 'new'}
                                moves={currentMoves}
                                variables={currentVariables.map(v => v.name)}
                                onUpdate={(moves) => {
                                    setCurrentMoves(moves);
                                    handleSavePiece({ moves }, true);
                                }}
                            />
                        </div>
                        {showTestBoard && selectedPieceId && (
                            <div className="mt-8 lg:mt-32 sticky top-32 animate-in fade-in slide-in-from-right-8 duration-500">
                                <PieceTestBoard 
                                    currentPiece={{
                                        id: selectedPieceId,
                                        name: currentName,
                                        pixelsWhite: currentPixelsWhite,
                                        pixelsBlack: currentPixelsBlack,
                                        imageWhite: currentImageWhite,
                                        imageBlack: currentImageBlack,
                                        moves: currentMoves,
                                    } as any}
                                    pieceColor={editingColor}
                                />
                            </div>
                        )}
                    </div>
                )}
            </div>

            <PieceEditorSidebar
                pieces={project.customPieces as any}
                selectedPieceId={selectedPieceId}
                setSelectedPieceId={(id: string) => selectPiece(id)}
                onCreateNewPiece={() => createNewPiece()}
                onSavePiece={() => handleSavePiece()}
                isSaving={isSaving}
                saveStatus={saveStatus}
                currentName={currentName}
                setCurrentName={setCurrentName}
                onNameChanged={(name) => {
                    if (name.trim().length > 0 && tutorial?.state.currentStepIndex === 5) {
                        tutorial.goNext();
                    }
                }}
                currentColor={editingColor}
                setCurrentColor={setEditingColor}
                mode={mode}
                undo={undo}
                redo={redo}
                canUndo={historyIndex > 0}
                canRedo={historyIndex < history.length - 1}
                onDeletePiece={handleDeletePiece}
                onGenerateInvertedPiece={() => {
                    if (editingColor === 'white') {
                        const inverted = currentPixelsWhite.map(row =>
                            row.map(pixel => invertLightness(pixel))
                        );
                        setCurrentPixelsBlack(inverted);
                        handleSavePiece({ pixelsBlack: inverted });
                        setEditingColor('black');
                    } else {
                        const inverted = currentPixelsBlack.map(row =>
                            row.map(pixel => invertLightness(pixel))
                        );
                        setCurrentPixelsWhite(inverted);
                        handleSavePiece({ pixelsWhite: inverted });
                        setEditingColor('white');
                    }
                    tutorial?.goNext();
                }}
                onImageUpload={handleImageUpload}
                projectId={projectId}
                onLoadPreset={(moves) => {
                    setCurrentMoves(moves);
                    handleSavePiece({ moves }, false);
                }}
                showTestBoard={showTestBoard}
                onToggleTestBoard={() => setShowTestBoard(!showTestBoard)}
            />
        </div>
    );
}
