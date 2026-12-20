'use client';

import React, { useState, useRef, useEffect, useCallback } from 'react';
import { GripVertical, GripHorizontal, Plus, X, Minus, ZoomIn, ZoomOut, Info } from 'lucide-react';
import { motion, AnimatePresence } from 'framer-motion';
import Image from 'next/image';
import { useTranslations } from 'next-intl';
import { getPieceImage } from '@/lib/gameData';
import { EditMode } from '@/types/editor';
import PieceRenderer from '@/components/game/PieceRenderer';
import { SquareGrid } from '@/lib/grid/SquareGrid';
import { HexGrid } from '@/lib/grid/HexGrid';
import { GridType, Coordinate } from '@/lib/grid/GridType';
import { resizeSquareBoard, trimToActiveSquares } from '@/lib/boardResize';

const gridMap: Record<string, GridType> = {
    square: new SquareGrid(),
    hex: new HexGrid()
};

const getPieceScale = (type: string) => {
    switch (type.toLowerCase()) {
        case 'king': return 0.98;
        case 'queen': return 0.96;
        case 'bishop': return 0.92;
        case 'knight': return 0.92;
        case 'rook': return 0.88;
        case 'pawn': return 0.85;
        default: return 0.95;
    }
};

interface BoardEditorProps {
    editMode: EditMode;
    selectedPiece: { type: string, color: string, movement?: 'run' | 'jump' };
    boardStyle: string;
    generateBoardData: (rows: number, cols: number, activeSquares: Set<string>, placedPieces: Record<string, { type: string; color: string; movement?: 'run' | 'jump' }>, gridType: 'square' | 'hex', squareLogic?: Record<string, any>) => void;
    customCollection: Record<string, any>;
    initialData?: {
        rows: number;
        cols: number;
        gridType?: 'square' | 'hex';
        activeSquares: string[];
        placedPieces: Record<string, { type: string; color: string; movement?: 'run' | 'jump' }>;
        squareLogic?: Record<string, any>;
    };
    onDeselect?: () => void;
}

// --- Memoized Square Component ---
const EditorSquare = React.memo(({
    squareSize,
    gridType,
    isActive,
    isBlackSquare,
    piece,
    editMode,
    selectedPiece,
    boardStyle,
    onPointerDown,
    onContextMenu,
    onDrop,
    customCollection,
    coord
}: {
    squareSize: number,
    gridType: 'square' | 'hex',
    isActive: boolean,
    isBlackSquare: boolean,
    piece?: { type: string, color: string },
    editMode: string,
    selectedPiece: { type: string, color: string },
    boardStyle: string,
    onPointerDown: (coord: Coordinate, e: React.PointerEvent) => void,
    onContextMenu: (coord: Coordinate, e: React.MouseEvent) => void,
    onDrop: (coord: Coordinate, e: React.DragEvent) => void,
    customCollection?: Record<string, any>,
    coord: Coordinate
}) => {
    const grid = gridMap[gridType];
    const lookupKey = piece ? `${piece.type}_${piece.color}` : '';
    const customPiece = piece ? (
        customCollection?.[lookupKey] ||
        customCollection?.[piece.type] ||
        Object.values(customCollection || {}).find((p: any) => p.name === piece.type && p.color === piece.color)
    ) : undefined;
    const pixels = customPiece?.pixels;
    const image = customPiece?.image;

    const clipPath = gridType === 'hex'
        ? 'polygon(50% 0%, 100% 25%, 100% 75%, 50% 100%, 0% 75%, 0% 25%)'
        : 'none';

    return (
        <div
            style={{
                width: squareSize,
                height: squareSize,
                clipPath: clipPath
            }}
            data-square-key={grid.coordToString(coord)}
            className={`
                pointer-events-auto relative flex items-center justify-center group transition-colors duration-150
                ${isActive
                    ? (isBlackSquare ? 'bg-[#779954]' : 'bg-[#e9edcc]')
                    : 'bg-gray-300/10 border border-gray-400/20 border-dashed hover:border-accent hover:bg-accent/10 cursor-pointer'}
                ${editMode === 'pieces' && isActive ? 'cursor-cell' : ''}
            `}
            onContextMenu={(e) => onContextMenu(coord, e)}
            onPointerDown={(e) => onPointerDown(coord, e)}
            onDragOver={(e) => {
                e.preventDefault();
                e.dataTransfer.dropEffect = 'move';
            }}
            onDrop={(e) => onDrop(coord, e)}
        >
            {/* Piece rendering */}
            {isActive && piece && (
                <div className="relative z-10 w-full h-full flex items-center justify-center pointer-events-none transform transition-transform group-hover:scale-105">
                    <PieceRenderer
                        type={customPiece ? customPiece.name : piece.type}
                        color={piece.color}
                        size={squareSize * getPieceScale(piece.type)}
                        boardStyle={boardStyle}
                        className="drop-shadow-lg"
                        pixels={pixels}
                        image={image}
                    />
                </div>
            )}

            {/* Edit Mode HUD overlay */}
            {editMode === 'shape' && (
                <>
                    {!isActive && (
                        <Plus className="text-accent opacity-0 group-hover:opacity-100 transition-all transform scale-50 group-hover:scale-100" size={24} />
                    )}
                    {isActive && !piece && (
                        <div className="absolute inset-0 flex items-center justify-center opacity-0 group-hover:opacity-100 bg-red-500/10 transition-all rounded-sm">
                            <X className="text-red-500 drop-shadow-md" size={32} strokeWidth={3} />
                        </div>
                    )}
                </>
            )}

            {editMode === 'pieces' && isActive && !piece && (
                <div className="opacity-0 group-hover:opacity-60 transition-opacity pointer-events-none">
                    <PieceRenderer
                        type={selectedPiece.type}
                        color={selectedPiece.color}
                        size={squareSize * getPieceScale(selectedPiece.type)}
                        boardStyle={boardStyle}
                    />
                </div>
            )}
        </div>
    );
});

export default function BoardEditor({ editMode, selectedPiece, boardStyle, generateBoardData, customCollection, initialData, onDeselect }: BoardEditorProps) {
    const t = useTranslations('Editor.Board');
    const [rows, setRows] = useState<number>(() => initialData?.rows || Number(localStorage.getItem('rows') || 8));
    const [cols, setCols] = useState<number>(() => initialData?.cols || Number(localStorage.getItem('cols') || 8));
    const [gridType, setGridType] = useState<'square' | 'hex'>(() => initialData?.gridType || (localStorage.getItem('gridType') as 'square' | 'hex') || 'square');
    const grid = gridMap[gridType];

    const [placedPieces, setPlacedPieces] = useState<Record<string, { type: string; color: string, size: number, movement?: 'run' | 'jump' }>>(() => {
        if (initialData?.placedPieces) return initialData.placedPieces as any;
        try {
            return JSON.parse(localStorage.getItem('placedPieces') || '{}');
        } catch {
            return {};
        }
    });

    const [activeSquares, setActiveSquares] = useState<Set<string>>(() => {
        if (initialData?.activeSquares) return new Set(initialData.activeSquares);
        try {
            const stored = localStorage.getItem('activeSquares');
            if (stored) return new Set(stored.startsWith('[') ? JSON.parse(stored) : []);
        } catch { }
        return new Set();
    });

    // Per-square logic is keyed by square id like the pieces, so it has to move and be
    // trimmed together with them when the board is resized.
    const initialSquareLogicRef = useRef<Record<string, any>>(initialData?.squareLogic || {});
    const [squareLogic, setSquareLogic] = useState<Record<string, any>>(initialSquareLogicRef.current);

    // --- History for Undo/Redo ---
    const [history, setHistory] = useState<{
        placedPieces: Record<string, { type: string; color: string, size: number, movement?: 'run' | 'jump' }>;
        squareLogic: Record<string, any>;
        activeSquares: Set<string>;
        rows: number;
        cols: number;
        gridType: 'square' | 'hex';
    }[]>([]);
    const [historyIndex, setHistoryIndex] = useState(-1);
    const [symmetry, setSymmetry] = useState<'none' | 'horizontal' | 'vertical' | 'rotational'>('none');

    const saveToHistory = (
        pPieces: Record<string, { type: string; color: string, size: number, movement?: 'run' | 'jump' }>,
        aSquares: Set<string>,
        r: number,
        c: number,
        gt: 'square' | 'hex',
        sLogic: Record<string, any> = squareLogicRef.current
    ) => {
        const newState = {
            placedPieces: JSON.parse(JSON.stringify(pPieces)),
            squareLogic: sLogic,
            activeSquares: new Set(aSquares),
            rows: r,
            cols: c,
            gridType: gt
        };

        setHistory(prev => {
            const next = prev.slice(0, historyIndex + 1);
            next.push(newState);
            if (next.length > 50) next.shift(); // Max 50 undos
            return next;
        });
        setHistoryIndex(prev => {
            const next = prev + 1;
            return next > 49 ? 49 : next;
        });
    };

    const undo = () => {
        if (historyIndex <= 0) return;
        const prevState = history[historyIndex - 1];
        setPlacedPieces(prevState.placedPieces);
        setSquareLogic(prevState.squareLogic);
        setActiveSquares(new Set(prevState.activeSquares));
        setRows(prevState.rows);
        setCols(prevState.cols);
        setGridType(prevState.gridType);
        setHistoryIndex(prev => prev - 1);
    };

    const redo = () => {
        if (historyIndex >= history.length - 1) return;
        const nextState = history[historyIndex + 1];
        setPlacedPieces(nextState.placedPieces);
        setSquareLogic(nextState.squareLogic);
        setActiveSquares(new Set(nextState.activeSquares));
        setRows(nextState.rows);
        setCols(nextState.cols);
        setGridType(nextState.gridType);
        setHistoryIndex(prev => prev + 1);
    };

    // Initial history
    useEffect(() => {
        if (history.length === 0) {
            saveToHistory(placedPieces, activeSquares, rows, cols, gridType);
        }
    }, []);

    const [zoom, setZoom] = useState(1);
    const [isPainting, setIsPainting] = useState(false);
    const [isRightClickPainting, setIsRightClickPainting] = useState(false);
    const [paintValue, setPaintValue] = useState<boolean | null>(null); // For shape mode: true=activate, false=deactivate
    const paintValueRef = useRef<boolean | null>(null);
    const isPaintingRef = useRef(false);
    const isRightClickPaintingRef = useRef(false);

    useEffect(() => { paintValueRef.current = paintValue; }, [paintValue]);
    useEffect(() => { isPaintingRef.current = isPainting; }, [isPainting]);
    useEffect(() => { isRightClickPaintingRef.current = isRightClickPainting; }, [isRightClickPainting]);

    const containerRef = useRef<HTMLDivElement>(null);
    const hasInitializedRef = useRef(false);


    // Refs for stable state access in event listeners
    const rowsRef = useRef(rows);
    const colsRef = useRef(cols);
    const gridTypeRef = useRef(gridType);
    const activeSquaresRef = useRef(activeSquares);
    const squareSizeRef = useRef(70);
    const placedPiecesRef = useRef(placedPieces);
    const squareLogicRef = useRef(squareLogic);

    useEffect(() => { rowsRef.current = rows; }, [rows]);
    useEffect(() => { colsRef.current = cols; }, [cols]);
    useEffect(() => { gridTypeRef.current = gridType; }, [gridType]);
    useEffect(() => { activeSquaresRef.current = activeSquares; }, [activeSquares]);
    // squareSizeRef updated via currentSquareSize effect below
    useEffect(() => { placedPiecesRef.current = placedPieces; }, [placedPieces]);
    useEffect(() => { squareLogicRef.current = squareLogic; }, [squareLogic]);

    // Applies a new board shape (squares, pieces, square logic and size) in one step and keeps
    // the refs in step right away, so several resize events in a row build on each other.
    const commitBoard = (next: {
        activeSquares: Set<string>;
        placedPieces: Record<string, any>;
        squareLogic: Record<string, any>;
        rows: number;
        cols: number;
    }) => {
        activeSquaresRef.current = next.activeSquares;
        placedPiecesRef.current = next.placedPieces;
        squareLogicRef.current = next.squareLogic;
        rowsRef.current = next.rows;
        colsRef.current = next.cols;
        setActiveSquares(next.activeSquares);
        setPlacedPieces(next.placedPieces);
        setSquareLogic(next.squareLogic);
        setRows(next.rows);
        setCols(next.cols);
    };

    // Direct grid size editing state
    const [colsInput, setColsInput] = useState(String(cols));
    const [rowsInput, setRowsInput] = useState(String(rows));
    const [hexRadiusInput, setHexRadiusInput] = useState(String(Math.floor(rows / 2)));
    useEffect(() => { setColsInput(String(cols)); }, [cols]);
    useEffect(() => { setRowsInput(String(rows)); }, [rows]);
    useEffect(() => { setHexRadiusInput(String(Math.floor(rows / 2))); }, [rows]);

    const applySquareResize = (newCols: number, newRows: number) => {
        newCols = Math.max(1, Math.min(20, newCols));
        newRows = Math.max(1, Math.min(20, newRows));
        const next = resizeSquareBoard(
            { activeSquares: activeSquaresRef.current, placedPieces: placedPiecesRef.current, squareLogic: squareLogicRef.current },
            colsRef.current, rowsRef.current, newCols, newRows
        );
        commitBoard({ ...next, rows: newRows, cols: newCols });
        saveToHistory(next.placedPieces, next.activeSquares, newRows, newCols, gridType, next.squareLogic);
    };

    useEffect(() => {
        if (activeSquares.size === 0) {
            const initialTiles = grid.generateInitialGrid(rows, cols);
            const newSet = new Set<string>(initialTiles.map(t => grid.coordToString(t)));
            setActiveSquares(newSet);
        }
    }, [rows, cols, activeSquares.size, grid]);

    useEffect(() => {
        if (!hasInitializedRef.current) {
            hasInitializedRef.current = true;
            return;
        }

        const timer = setTimeout(() => {
            localStorage.setItem('rows', rows.toString());
            localStorage.setItem('cols', cols.toString());
            localStorage.setItem('gridType', gridType);
            localStorage.setItem('placedPieces', JSON.stringify(placedPieces));
            localStorage.setItem('activeSquares', JSON.stringify(Array.from(activeSquares)));

            // Only hand the square logic over when it changed, so plain edits keep using the light board save.
            generateBoardData(rows, cols, activeSquares, placedPieces, gridType, squareLogic !== initialSquareLogicRef.current ? squareLogic : undefined);
        }, 500); // 500ms debounce

        return () => clearTimeout(timer);
    }, [rows, cols, gridType, placedPieces, activeSquares, squareLogic, generateBoardData]);

    const [windowSize, setWindowSize] = useState({ w: 1000, h: 800 });
    useEffect(() => {
        if (typeof window === 'undefined') return;
        setWindowSize({ w: window.innerWidth, h: window.innerHeight });
        const handleResize = () => setWindowSize({ w: window.innerWidth, h: window.innerHeight });
        window.addEventListener('resize', handleResize);
        return () => window.removeEventListener('resize', handleResize);
    }, []);

    const calculateSquareSize = useCallback((r: number, c: number, z: number, winW: number, winH: number) => {
        const isLarge = winW >= 1024;
        const availableWidth = isLarge ? winW - 420 : winW - 48;
        const availableHeight = isLarge ? winH - 180 : winH * 0.45;
        const widthBasedSize = Math.floor(availableWidth / (c + 1));
        const heightBasedSize = Math.floor(availableHeight / (r + 1));
        return Math.max(28, Math.min(widthBasedSize, heightBasedSize, 70)) * z;
    }, []);

    const currentSquareSize = calculateSquareSize(rows, cols, zoom, windowSize.w, windowSize.h);
    const SQUARE_SIZE = currentSquareSize;

    useEffect(() => {
        squareSizeRef.current = currentSquareSize;
    }, [currentSquareSize]);

    // Keybinds for Zoom & Undo/Redo
    useEffect(() => {
        const handleKeyDown = (e: KeyboardEvent) => {
            // Typing in a field (grid size, etc.) must not zoom or undo the board
            const target = e.target as HTMLElement | null;
            if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT' || target.isContentEditable)) return;
            if ((e.ctrlKey || e.metaKey) && e.key === 'z') {
                e.preventDefault();
                undo();
            } else if ((e.ctrlKey || e.metaKey) && e.key === 'y') {
                e.preventDefault();
                redo();
            } else if (e.key === '+' || e.key === '=') {
                setZoom(prev => Math.min(2.5, prev + 0.1));
            } else if (e.key === '-' || e.key === '_') {
                setZoom(prev => Math.max(0.3, prev - 0.1));
            }
        };
        window.addEventListener('keydown', handleKeyDown);
        return () => window.removeEventListener('keydown', handleKeyDown);
    }, [history, historyIndex]); // Depend on history for undo/redo functions to be fresh



    // Resizing logic
    const resizingRef = useRef<'top' | 'bottom' | 'left' | 'right' | null>(null);
    const startPosRef = useRef<{ x: number, y: number } | null>(null);
    const startDimRef = useRef<{ rows: number, cols: number } | null>(null);

    // Unified pointer handling (mouse, touch and pen) for the resize handles
    const handlePointerDown = (type: 'top' | 'bottom' | 'left' | 'right', e: React.PointerEvent) => {
        if (e.pointerType === 'mouse' && e.button !== 0) return;
        e.preventDefault();
        resizingRef.current = type;
        startPosRef.current = { x: e.clientX, y: e.clientY };
        startDimRef.current = { rows, cols };

        document.addEventListener('pointermove', handlePointerMove);
        document.addEventListener('pointerup', handlePointerUp);
        document.addEventListener('pointercancel', handlePointerUp);
    };

    const handlePointerMove = (e: PointerEvent) => {
        if (!resizingRef.current || !startPosRef.current || !startDimRef.current) return;

        const dx = e.clientX - startPosRef.current.x;
        const dy = e.clientY - startPosRef.current.y;

        // Hex resize: side handles change width (cols), top/bottom change height (rows)
        if (gridTypeRef.current === 'hex') {
            const isHorizontal = resizingRef.current === 'right' || resizingRef.current === 'left';
            const dragDelta = isHorizontal
                ? (resizingRef.current === 'right' ? dx : -dx)
                : (resizingRef.current === 'bottom' ? dy : -dy);

            const startDim = isHorizontal ? startDimRef.current.cols : startDimRef.current.rows;
            const currentDim = isHorizontal ? colsRef.current : rowsRef.current;
            const dimDelta = Math.floor(dragDelta / squareSizeRef.current) * 2; // *2 because radius -> diameter
            const newDim = Math.max(2, Math.min(20, startDim + dimDelta));

            if (newDim !== currentDim) {
                const newRows = isHorizontal ? rowsRef.current : newDim;
                const newCols = isHorizontal ? newDim : colsRef.current;

                // Regenerate hex grid with new dimensions
                const hexGrid = gridMap['hex'];
                const newTiles = hexGrid.generateInitialGrid(newRows, newCols);
                const newActive = new Set(newTiles.map(t => hexGrid.coordToString(t)));

                // Preserve pieces and square logic that still fit in the new grid
                const trimmed = trimToActiveSquares(placedPiecesRef.current, squareLogicRef.current, newActive);
                commitBoard({ activeSquares: newActive, ...trimmed, rows: newRows, cols: newCols });
            }
            return;
        }

        // Square grid resize logic. Pieces, square logic and squares are moved/trimmed together.
        // Left/top use a 2x multiplier for the centered layout and shift everything by the size change.
        const edge = resizingRef.current;
        let newCols = colsRef.current;
        let newRows = rowsRef.current;
        if (edge === 'right') newCols = startDimRef.current.cols + Math.floor(dx / squareSizeRef.current);
        else if (edge === 'left') newCols = startDimRef.current.cols + Math.floor(-dx * 2 / squareSizeRef.current);
        else if (edge === 'bottom') newRows = startDimRef.current.rows + Math.floor(dy / squareSizeRef.current);
        else if (edge === 'top') newRows = startDimRef.current.rows + Math.floor(-dy * 2 / squareSizeRef.current);
        newCols = Math.max(1, Math.min(20, newCols));
        newRows = Math.max(1, Math.min(20, newRows));
        if (newCols === colsRef.current && newRows === rowsRef.current) return;

        const shiftX = edge === 'left' ? newCols - colsRef.current : 0;
        const shiftY = edge === 'top' ? newRows - rowsRef.current : 0;
        const next = resizeSquareBoard(
            { activeSquares: activeSquaresRef.current, placedPieces: placedPiecesRef.current, squareLogic: squareLogicRef.current },
            colsRef.current, rowsRef.current, newCols, newRows, shiftX, shiftY
        );
        commitBoard({ ...next, rows: newRows, cols: newCols });
    };

    const handlePointerUp = () => {
        if (resizingRef.current) {
            saveToHistory(placedPiecesRef.current, activeSquaresRef.current, rowsRef.current, colsRef.current, gridType);
        }
        resizingRef.current = null;
        startPosRef.current = null;
        startDimRef.current = null;
        document.removeEventListener('pointermove', handlePointerMove);
        document.removeEventListener('pointerup', handlePointerUp);
        document.removeEventListener('pointercancel', handlePointerUp);
    };

    const getSymmetricSquares = useCallback((coord: Coordinate) => {
        return symmetry !== 'none'
            ? grid.getSymmetryPoints(coord, symmetry, { rows, cols })
            : [];
    }, [grid, symmetry, rows, cols]);

    const handleSquareAction = useCallback((coord: Coordinate, isInitial: boolean) => {
        const key = grid.coordToString(coord);
        const symSquares = getSymmetricSquares(coord);

        if (editMode === 'shape') {
            if (isInitial) {
                const newValue = !activeSquaresRef.current.has(key);
                paintValueRef.current = newValue;
                setPaintValue(newValue);
                setActiveSquares(prev => {
                    const next = new Set(prev);
                    if (newValue) {
                        next.add(key);
                        symSquares.forEach(s => next.add(grid.coordToString(s)));
                    } else {
                        next.delete(key);
                        symSquares.forEach(s => next.delete(grid.coordToString(s)));
                    }
                    return next;
                });
                if (!newValue) {
                    setPlacedPieces(prev => {
                        const next = { ...prev };
                        delete next[key];
                        symSquares.forEach(s => delete next[grid.coordToString(s)]);
                        return next;
                    });
                }
            } else if (paintValueRef.current !== null) {
                const pv = paintValueRef.current;
                setActiveSquares(prev => {
                    const next = new Set(prev);
                    if (pv) {
                        next.add(key);
                        symSquares.forEach(s => next.add(grid.coordToString(s)));
                    } else {
                        next.delete(key);
                        symSquares.forEach(s => next.delete(grid.coordToString(s)));
                    }
                    return next;
                });
                if (!pv) {
                    setPlacedPieces(prev => {
                        const next = { ...prev };
                        delete next[key];
                        symSquares.forEach(s => delete next[grid.coordToString(s)]);
                        return next;
                    });
                }
            }
        } else if (editMode === 'pieces') {
            if (activeSquaresRef.current.has(key)) {
                const pieceToPlace = {
                    type: String(selectedPiece.type),
                    color: String(selectedPiece.color),
                    size: squareSizeRef.current * 0.8, // use ref
                    movement: selectedPiece.movement
                };

                setPlacedPieces((prev: any) => {
                    const next = { ...prev, [key]: pieceToPlace };
                    symSquares.forEach(s => {
                        const symKey = grid.coordToString(s);
                        if (activeSquaresRef.current.has(symKey)) {
                            next[symKey] = { ...pieceToPlace };
                        }
                    });
                    return next;
                });
            }
        }
    }, [editMode, selectedPiece.type, selectedPiece.color, symmetry, grid, getSymmetricSquares]);

    // Square the pointer last acted on while dragging, so a square is only painted once per visit
    const lastPaintedKeyRef = useRef<string | null>(null);
    // When the right button went down on a square (Windows fires "contextmenu" only after mouseup)
    const rightDownAtRef = useRef(0);

    const eraseAt = useCallback((coord: Coordinate, startPainting: boolean) => {
        const key = grid.coordToString(coord);
        const symSquares = getSymmetricSquares(coord);

        if (editMode === 'pieces') {
            if (startPainting) {
                isRightClickPaintingRef.current = true;
                setIsRightClickPainting(true);
            }
            setPlacedPieces(prev => {
                const next = { ...prev };
                delete next[key];
                symSquares.forEach(s => delete next[grid.coordToString(s)]);
                return next;
            });
        } else if (editMode === 'shape' && activeSquaresRef.current.has(key)) {
            if (startPainting) {
                isRightClickPaintingRef.current = true;
                setIsRightClickPainting(true);
            }
            setActiveSquares(prev => {
                const next = new Set(prev);
                next.delete(key);
                symSquares.forEach(s => next.delete(grid.coordToString(s)));
                return next;
            });
            setPlacedPieces(prev => {
                const next = { ...prev };
                delete next[key];
                symSquares.forEach(s => delete next[grid.coordToString(s)]);
                return next;
            });
        }
    }, [editMode, grid, getSymmetricSquares]);

    // One handler for mouse, touch and pen: a tap fires exactly one pointerdown, so a square is
    // toggled once (touch + emulated mouse events used to toggle it off and on again).
    const handleSquarePointerDown = useCallback((coord: Coordinate, e: React.PointerEvent) => {
        if (e.pointerType === 'mouse' && e.button === 2) {
            // Erase right away on press. Waiting for "contextmenu" is too late on Windows, where it
            // fires after the button was released and left erase mode switched on.
            rightDownAtRef.current = Date.now();
            lastPaintedKeyRef.current = grid.coordToString(coord);
            eraseAt(coord, true);
            return;
        }
        if (e.pointerType === 'mouse' && e.button !== 0) return;

        lastPaintedKeyRef.current = grid.coordToString(coord);
        isPaintingRef.current = true;
        setIsPainting(true);
        handleSquareAction(coord, true);
    }, [handleSquareAction, eraseAt, grid]);

    // Finger/pen/mouse drag across squares. Touch pointers stay tied to the square they started
    // on, so the square under the pointer is looked up from its position instead of enter events.
    const handleBoardPointerMove = useCallback((e: React.PointerEvent) => {
        if (!isPaintingRef.current && !isRightClickPaintingRef.current) return;
        const el = document.elementFromPoint(e.clientX, e.clientY);
        const key = el?.closest('[data-square-key]')?.getAttribute('data-square-key');
        if (!key || key === lastPaintedKeyRef.current) return;
        lastPaintedKeyRef.current = key;
        const coord = grid.stringToCoord(key);

        if (isPaintingRef.current) {
            handleSquareAction(coord, false);
        }
        if (isRightClickPaintingRef.current && editMode === 'pieces') {
            setPlacedPieces(prev => {
                const next = { ...prev };
                delete next[key];
                return next;
            });
        }
    }, [handleSquareAction, editMode, grid]);

    const handleDrop = useCallback((coord: Coordinate, e: React.DragEvent) => {
        e.preventDefault();
        try {
            const data = JSON.parse(e.dataTransfer.getData('piece'));
            if (data && data.type && data.color) {
                const key = grid.coordToString(coord);
                if (activeSquaresRef.current.has(key)) {
                    const pieceToPlace = {
                        type: data.type,
                        color: data.color,
                        size: squareSizeRef.current * 0.8,
                        movement: data.movement
                    };

                    const next: Record<string, any> = { ...placedPiecesRef.current, [key]: pieceToPlace };
                    getSymmetricSquares(coord).forEach((s: Coordinate) => {
                        const symKey = grid.coordToString(s);
                        if (activeSquaresRef.current.has(symKey)) {
                            next[symKey] = { ...pieceToPlace };
                        }
                    });
                    placedPiecesRef.current = next as any;
                    setPlacedPieces(next as any);
                    // A drop is one finished edit, so it gets its own undo step
                    saveToHistory(next as any, activeSquaresRef.current, rowsRef.current, colsRef.current, gridTypeRef.current);
                }
            }
        } catch (err) {
            console.error('Drop error:', err);
        }
    }, [grid, symmetry, getSymmetricSquares]);

    const saveToHistoryRef = useRef(saveToHistory);
    saveToHistoryRef.current = saveToHistory;

    useEffect(() => {
        const handleGlobalPointerUp = () => {
            if (isPaintingRef.current || isRightClickPaintingRef.current) {
                saveToHistoryRef.current(placedPiecesRef.current, activeSquaresRef.current, rowsRef.current, colsRef.current, gridTypeRef.current);
            }
            isPaintingRef.current = false;
            isRightClickPaintingRef.current = false;
            paintValueRef.current = null;
            lastPaintedKeyRef.current = null;
            setIsPainting(false);
            setIsRightClickPainting(false);
            setPaintValue(null);
        };
        window.addEventListener('pointerup', handleGlobalPointerUp);
        window.addEventListener('pointercancel', handleGlobalPointerUp);
        return () => {
            window.removeEventListener('pointerup', handleGlobalPointerUp);
            window.removeEventListener('pointercancel', handleGlobalPointerUp);
        };
    }, []);

    // Right button is handled on pointerdown. "contextmenu" still arrives for a touch long-press
    // (or the menu key), which erases that one square without starting a drag-erase mode.
    const handleContextMenu = useCallback((coord: Coordinate, e: React.MouseEvent) => {
        e.preventDefault();
        if (Date.now() - rightDownAtRef.current < 1000) return;
        eraseAt(coord, false);
        saveToHistoryRef.current(placedPiecesRef.current, activeSquaresRef.current, rowsRef.current, colsRef.current, gridTypeRef.current);
    }, [eraseAt]);

    const clearBoard = () => {
        setPlacedPieces({});
        saveToHistory({}, activeSquares, rows, cols, gridType);
    };

    const [showHexGuide, setShowHexGuide] = useState(false);

    const HexGuide = () => (
        <motion.div
            initial={{ opacity: 0, x: 20 }}
            animate={{ opacity: 1, x: 0 }}
            exit={{ opacity: 0, x: 20 }}
            className="fixed right-6 top-1/2 -translate-y-1/2 w-80 bg-white/95 dark:bg-stone-900/95 backdrop-blur-xl p-6 rounded-3xl border border-stone-200 dark:border-white/10 shadow-2xl z-100 max-h-[80vh] overflow-y-auto"
        >
            <div className="flex items-center justify-between mb-6">
                <h3 className="text-xl font-black text-stone-900 dark:text-white uppercase tracking-tight">{t('HexGuide.title')}</h3>
                <button onClick={() => setShowHexGuide(false)} className="p-2 hover:bg-stone-100 dark:hover:bg-white/10 rounded-full transition-colors">
                    <X size={18} />
                </button>
            </div>

            <div className="space-y-6">
                <section>
                    <h4 className="text-xs font-black text-amber-500 uppercase tracking-widest mb-3">{t('HexGuide.generalTitle')}</h4>
                    <p className="text-sm text-stone-600 dark:text-white/60 leading-relaxed">
                        {t('HexGuide.generalDesc')}
                    </p>
                </section>

                <div className="space-y-4">
                    {[
                        { piece: t('HexGuide.pawn'), desc: t('HexGuide.pawnDesc') },
                        { piece: t('HexGuide.rook'), desc: t('HexGuide.rookDesc') },
                        { piece: t('HexGuide.bishop'), desc: t('HexGuide.bishopDesc') },
                        { piece: t('HexGuide.knight'), desc: t('HexGuide.knightDesc') },
                        { piece: t('HexGuide.king'), desc: t('HexGuide.kingDesc') },
                        { piece: t('HexGuide.queen'), desc: t('HexGuide.queenDesc') }
                    ].map((item: any) => (
                        <div key={item.piece} className="bg-stone-100 dark:bg-white/5 p-3 rounded-xl border border-stone-200 dark:border-white/5">
                            <div className="text-sm font-bold text-stone-900 dark:text-white mb-1">{item.piece}</div>
                            <div className="text-xs text-stone-500 dark:text-white/40 leading-relaxed">{item.desc}</div>
                        </div>
                    ))}
                </div>

                <div className="p-4 bg-amber-500/10 rounded-xl border border-amber-500/20">
                    <p className="text-[10px] text-amber-600 dark:text-amber-400 font-medium leading-relaxed uppercase tracking-wider">
                        {t('HexGuide.note')}
                    </p>
                </div>
            </div>
        </motion.div>
    );

    return (
        <div ref={containerRef} className="flex flex-col items-center animate-in fade-in zoom-in duration-500 w-full">
            {/* Controls Overlay — two rows */}
            <div className="relative z-50 flex flex-col items-center gap-2 mb-8 px-4 py-3 bg-white/90 dark:bg-stone-900/90 backdrop-blur-md rounded-2xl border border-stone-200 dark:border-white/10 shadow-xl max-w-[95vw]">

                {/* ── Row 1: Board shape ── */}
                <div className="flex flex-wrap items-center justify-center gap-2">
                    {/* Grid Type */}
                    <div className="flex bg-stone-100 dark:bg-white/5 rounded-xl p-1 border border-stone-200 dark:border-white/5">
                        {[
                            { id: 'square', label: t('gridSquare') },
                            { id: 'hex', label: t('gridHex') }
                        ].map(g => (
                            <button
                                key={g.id}
                                onClick={() => {
                                    if (confirm(t('confirmGridSwitch'))) {
                                        setGridType(g.id as any);
                                        const newGrid = gridMap[g.id];
                                        const initialTiles = newGrid.generateInitialGrid(rows, cols);
                                        const newActive = new Set(initialTiles.map(t => newGrid.coordToString(t)));
                                        setActiveSquares(newActive);
                                        setPlacedPieces({});
                                        placedPiecesRef.current = {};
                                        // Square ids of the old grid mean nothing on the new one
                                        setSquareLogic({});
                                        squareLogicRef.current = {};
                                        saveToHistory({}, newActive, rows, cols, g.id as any, {});
                                    }
                                }}
                                className={`px-3 py-1.5 rounded-lg text-[10px] font-bold uppercase transition-all ${gridType === g.id ? 'bg-white dark:bg-stone-800 text-accent shadow-sm' : 'text-stone-500 dark:text-white/40 hover:text-stone-900 dark:hover:text-white'}`}
                            >
                                {g.label}
                            </button>
                        ))}
                    </div>

                    <div className="hidden sm:block w-px h-6 bg-stone-900/10 dark:bg-white/10" />

                    {/* Grid Size — click the number to edit, Enter/blur to confirm */}
                    <div className="flex items-center gap-1" title={t('gridSize')}>
                        {gridType === 'square' ? (
                            <>
                                <input
                                    type="number"
                                    value={colsInput}
                                    onChange={e => setColsInput(e.target.value)}
                                    onBlur={() => {
                                        const v = Math.max(1, Math.min(20, parseInt(colsInput) || cols));
                                        setColsInput(String(v));
                                        if (v !== cols) applySquareResize(v, rows);
                                    }}
                                    onKeyDown={e => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); }}
                                    className="w-9 text-center text-sm font-bold bg-transparent border-b-2 border-stone-300 dark:border-white/20 hover:border-accent focus:border-accent py-0.5 text-stone-900 dark:text-white outline-none cursor-text transition-colors [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none"
                                    min={1} max={20}
                                />
                                <span className="text-stone-400 dark:text-white/30 text-sm font-bold select-none">×</span>
                                <input
                                    type="number"
                                    value={rowsInput}
                                    onChange={e => setRowsInput(e.target.value)}
                                    onBlur={() => {
                                        const v = Math.max(1, Math.min(20, parseInt(rowsInput) || rows));
                                        setRowsInput(String(v));
                                        if (v !== rows) applySquareResize(cols, v);
                                    }}
                                    onKeyDown={e => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); }}
                                    className="w-9 text-center text-sm font-bold bg-transparent border-b-2 border-stone-300 dark:border-white/20 hover:border-accent focus:border-accent py-0.5 text-stone-900 dark:text-white outline-none cursor-text transition-colors [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none"
                                    min={1} max={20}
                                />
                            </>
                        ) : (
                            <div className="flex items-center gap-1.5">
                                <span className="text-[10px] text-stone-500 dark:text-white/40 uppercase font-bold">{t('radius')}</span>
                                <input
                                    type="number"
                                    value={hexRadiusInput}
                                    onChange={e => setHexRadiusInput(e.target.value)}
                                    onBlur={() => {
                                        const v = Math.max(1, Math.min(10, parseInt(hexRadiusInput) || Math.floor(rows / 2)));
                                        setHexRadiusInput(String(v));
                                        const newDim = v * 2 + 1;
                                        if (newDim !== rows || newDim !== cols) {
                                            const hexGrid = gridMap['hex'];
                                            const newTiles = hexGrid.generateInitialGrid(newDim, newDim);
                                            const newActive = new Set(newTiles.map(t => hexGrid.coordToString(t)));
                                            const trimmed = trimToActiveSquares(placedPiecesRef.current, squareLogicRef.current, newActive);
                                            commitBoard({ activeSquares: newActive, ...trimmed, rows: newDim, cols: newDim });
                                            saveToHistory(trimmed.placedPieces, newActive, newDim, newDim, 'hex', trimmed.squareLogic);
                                        }
                                    }}
                                    onKeyDown={e => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); }}
                                    className="w-9 text-center text-sm font-bold bg-transparent border-b-2 border-stone-300 dark:border-white/20 hover:border-accent focus:border-accent py-0.5 text-stone-900 dark:text-white outline-none cursor-text transition-colors [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none"
                                    min={1} max={10}
                                />
                            </div>
                        )}
                    </div>

                    <div className="hidden sm:block w-px h-6 bg-stone-900/10 dark:bg-white/10" />

                    {/* Symmetry */}
                    <div className="flex bg-stone-100 dark:bg-white/5 rounded-xl p-1 border border-stone-200 dark:border-white/5">
                        {[
                            { id: 'none', label: t('symNone') },
                            { id: 'horizontal', label: t('symH') },
                            { id: 'vertical', label: t('symV') },
                            { id: 'rotational', label: t('symR') }
                        ].map(s => (
                            <button
                                key={s.id}
                                onClick={() => setSymmetry(s.id as any)}
                                className={`px-2.5 py-1.5 rounded-lg text-[10px] font-bold uppercase transition-all ${symmetry === s.id ? 'bg-white dark:bg-stone-800 text-accent shadow-sm' : 'text-stone-500 dark:text-white/40 hover:text-stone-900 dark:hover:text-white'}`}
                                title={`${s.label} Symmetry`}
                            >
                                {s.label}
                            </button>
                        ))}
                    </div>
                </div>

                {/* ── Row 2: View controls ── */}
                <div className="flex flex-wrap items-center justify-center gap-2">
                    {/* Zoom */}
                    <div className="flex items-center gap-1.5">
                        <button
                            onClick={() => setZoom(prev => Math.max(0.5, prev - 0.1))}
                            className="p-1.5 rounded-lg bg-stone-100 dark:bg-white/5 hover:bg-stone-200 dark:hover:bg-white/10 text-stone-600 dark:text-white/60 hover:text-stone-900 dark:hover:text-white transition-all border border-stone-200 dark:border-white/5 active:scale-95"
                            title="Zoom Out"
                        >
                            <Minus size={13} />
                        </button>
                        <span className="text-xs font-bold text-stone-900 dark:text-white tabular-nums min-w-[3rem] text-center">{Math.round(zoom * 100)}%</span>
                        <button
                            onClick={() => setZoom(prev => Math.min(2, prev + 0.1))}
                            className="p-1.5 rounded-lg bg-stone-100 dark:bg-white/5 hover:bg-stone-200 dark:hover:bg-white/10 text-stone-600 dark:text-white/60 hover:text-stone-900 dark:hover:text-white transition-all border border-stone-200 dark:border-white/5 active:scale-95"
                            title="Zoom In"
                        >
                            <Plus size={13} />
                        </button>
                    </div>

                    <div className="hidden sm:block w-px h-4 bg-stone-900/10 dark:bg-white/10" />

                    {/* Clear + Hex Guide */}
                    <div className="flex items-center gap-2">
                        <button
                            onClick={clearBoard}
                            className="px-3 py-1.5 rounded-xl bg-red-500/10 border border-red-500/20 text-red-500 text-[10px] font-bold hover:bg-red-500 hover:text-white transition-all active:scale-95"
                        >
                            {t('clear')}
                        </button>
                        {gridType === 'hex' && (
                            <button
                                onClick={() => setShowHexGuide(!showHexGuide)}
                                className={`hidden lg:flex items-center gap-1.5 px-3 py-1.5 rounded-xl border transition-all font-bold text-[10px] ${showHexGuide
                                    ? 'bg-amber-500 text-bg border-amber-500 shadow-lg shadow-amber-500/20'
                                    : 'bg-white/50 dark:bg-white/5 border-stone-200 dark:border-white/10 text-stone-600 dark:text-white/60 hover:text-amber-500'
                                    }`}
                            >
                                <Info size={13} />
                                {t('guide')}
                            </button>
                        )}
                    </div>
                </div>
            </div>

            {/* Canvas Wrapper */}
            <div
                className="relative bg-transparent shadow-2xl rounded-sm transition-all duration-200 ease-out select-none"
                style={{
                    width: gridType === 'square' ? cols * SQUARE_SIZE : (Math.max(rows, cols) * 1.5 * SQUARE_SIZE),
                    height: gridType === 'square' ? rows * SQUARE_SIZE : (Math.max(rows, cols) * 1.5 * SQUARE_SIZE),
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    touchAction: 'none'
                }}
                onContextMenu={(e) => e.preventDefault()}
                onPointerMove={handleBoardPointerMove}
            >
                {/* deselect area */}
                <div
                    className="absolute inset-[-2000px] z-0"
                    onClick={(e) => {
                        if (e.target === e.currentTarget) {
                            onDeselect?.();
                        }
                    }}
                />

                <div className="relative w-full h-full z-10">
                    {grid.generateInitialGrid(rows, cols).map((coord) => {
                        const key = grid.coordToString(coord);
                        const pos = grid.getPixelPosition(coord, SQUARE_SIZE);
                        const isBlackSquare = gridType === 'square'
                            ? ((coord.x || 0) + (coord.y || 0)) % 2 === 1
                            : ((coord.q || 0) + (coord.r || 0)) % 2 === 0; // Checkerboard doesn't exist for hex, but we can fake highlight or use axial parity

                        return (
                            <div
                                key={key}
                                className="absolute transform -translate-x-1/2 -translate-y-1/2 pointer-events-none"
                                style={{
                                    left: pos.x + (gridType === 'hex' ? (Math.max(rows, cols) * 0.75 * SQUARE_SIZE) : 0),
                                    top: pos.y + (gridType === 'hex' ? (Math.max(rows, cols) * 0.75 * SQUARE_SIZE) : 0),
                                }}
                            >
                                <EditorSquare
                                    coord={coord}
                                    gridType={gridType}
                                    squareSize={SQUARE_SIZE}
                                    isActive={activeSquares.has(key)}
                                    isBlackSquare={isBlackSquare}
                                    piece={placedPieces[key]}
                                    editMode={editMode}
                                    selectedPiece={selectedPiece}
                                    boardStyle={boardStyle}
                                    onPointerDown={handleSquarePointerDown}
                                    onContextMenu={handleContextMenu}
                                    onDrop={handleDrop}
                                    customCollection={customCollection}
                                />
                            </div>
                        );
                    })}
                </div>

                {/* --- Resize Handles --- */}
                {/* RIGHT handle */}
                <div
                    data-tutorial-target="board-resize-handle"
                    className="absolute top-0 -right-10 w-10 h-full cursor-e-resize flex items-center justify-center group z-50"
                    onPointerDown={(e) => handlePointerDown('right', e)}
                    style={{ touchAction: 'none' }}
                >
                    <div className="w-8 h-16 bg-white dark:bg-gray-800 rounded-full shadow-lg border border-gray-200 dark:border-gray-700 flex items-center justify-center text-gray-400 group-hover:text-blue-500 group-hover:scale-110 transition-all">
                        <GripVertical size={20} />
                    </div>
                </div>

                {/* LEFT handle */}
                <div
                    data-tutorial-target="board-resize-handle"
                    className="absolute top-0 -left-10 w-10 h-full cursor-w-resize flex items-center justify-center group z-50"
                    onPointerDown={(e) => handlePointerDown('left', e)}
                    style={{ touchAction: 'none' }}
                >
                    <div className="w-8 h-16 bg-white dark:bg-gray-800 rounded-full shadow-lg border border-gray-200 dark:border-gray-700 flex items-center justify-center text-gray-400 group-hover:text-blue-500 group-hover:scale-110 transition-all">
                        <GripVertical size={20} />
                    </div>
                </div>

                {/* BOTTOM handle */}
                <div
                    data-tutorial-target="board-resize-handle"
                    className="absolute -bottom-10 left-0 w-full h-10 cursor-s-resize flex items-center justify-center group z-50"
                    onPointerDown={(e) => handlePointerDown('bottom', e)}
                    style={{ touchAction: 'none' }}
                >
                    <div className="h-8 w-16 bg-white dark:bg-gray-800 rounded-full shadow-lg border border-gray-200 dark:border-gray-700 flex items-center justify-center text-gray-400 group-hover:text-blue-500 group-hover:scale-110 transition-all">
                        <GripHorizontal size={20} />
                    </div>
                </div>

                {/* TOP handle */}
                <div
                    data-tutorial-target="board-resize-handle"
                    className="absolute -top-10 left-0 w-full h-10 cursor-n-resize flex items-center justify-center group z-50"
                    onPointerDown={(e) => handlePointerDown('top', e)}
                    style={{ touchAction: 'none' }}
                >
                    <div className="h-8 w-16 bg-white dark:bg-gray-800 rounded-full shadow-lg border border-gray-200 dark:border-gray-700 flex items-center justify-center text-gray-400 group-hover:text-blue-500 group-hover:scale-110 transition-all">
                        <GripHorizontal size={20} />
                    </div>
                </div>

                <AnimatePresence>
                    {showHexGuide && <HexGuide />}
                </AnimatePresence>
            </div>
        </div>
    );
}
