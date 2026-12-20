'use client';

import React, { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import { useRouter } from '@/i18n/navigation';
import { useTranslations } from 'next-intl';
import { Save, ChevronLeft, X, Loader2 } from 'lucide-react';
import { Project } from '@/types/Project';
import { SquareLogicDefinition } from '@/types/firestore';
import { useProject } from '@/hooks/useProject';
import { BlocklyWorkspace } from 'react-blockly';
import * as Blockly from 'blockly';
import { setCustomPieceTypes } from './blocklyDefinitions'; // Importing also registers the blocks
import { findDifferingSquares } from './bulkEdit';
import { useAIToolRegistration } from '@/hooks/useAIToolRegistration';
import SmallScreenNotice from '@/components/editor/SmallScreenNotice';

const SAVE_DEBOUNCE_MS = 2000;

interface BlockTemplate {
    id: string;
    type: 'trigger' | 'effect' | 'terminal';
    label: string;
    category: 'trigger' | 'effects';
    color: string;
    description: string;
    width: number;
}

const BLOCK_TEMPLATES: BlockTemplate[] = [
    {
        id: 'on-step',
        type: 'trigger',
        label: 'onStep',
        category: 'trigger',
        color: '#FFD700',
        description: 'Fires when a piece lands on this square.',
        width: 320
    },
    {
        id: 'on-proximity',
        type: 'trigger',
        label: 'onProximity',
        category: 'trigger',
        color: '#FFD700',
        description: 'Fires when a piece is near this square.',
        width: 320
    },
    {
        id: 'teleport',
        type: 'effect',
        label: 'teleport',
        category: 'effects',
        color: '#4169E1',
        description: 'Teleport the piece to another square.',
        width: 320
    },
    {
        id: 'disable-square',
        type: 'effect',
        label: 'disableSquare',
        category: 'effects',
        color: '#FF4500',
        description: 'Make this square inactive.',
        width: 280
    },
    {
        id: 'enable-square',
        type: 'effect',
        label: 'enableSquare',
        category: 'effects',
        color: '#32CD32',
        description: 'Make this square active.',
        width: 280
    },
    {
        id: 'kill',
        type: 'terminal',
        label: 'kill',
        category: 'effects',
        color: '#9370DB',
        description: 'Remove the piece from the board.',
        width: 240
    },
    {
        id: 'win',
        type: 'terminal',
        label: 'win',
        category: 'effects',
        color: '#9370DB',
        description: 'Declare a win for a specific side.',
        width: 320
    },
    {
        id: 'modify-var',
        type: 'effect',
        label: 'modVar',
        category: 'effects',
        color: '#4169E1',
        description: "Change a square variable's value (+=, -=, =).",
        width: 400
    },
    {
        id: 'if',
        type: 'effect',
        label: 'if',
        category: 'effects',
        color: '#8B5CF6',
        description: 'Compare a variable (or literal) to a value or another variable, then branch into THEN or ELSE.',
        width: 440
    }
];

export default function SquareLogicPageClient({ projectId }: { projectId: string }) {
    const router = useRouter();
    const t = useTranslations('Editor.Square'); // Use translations if available

    const {
        project,
        loading,
        saveProject
    } = useProject(projectId);

    const [selectedSquare, setSelectedSquare] = useState<string | null>(null);
    const [bulkMode, setBulkMode] = useState(false);
    const [selectedSquares, setSelectedSquares] = useState<string[]>([]);
    const [activeCategory, setActiveCategory] = useState<string>('trigger');
    const [variables, setVariables] = useState<{ id: string, name: string, value: any, isRandom?: boolean, min?: number, max?: number }[]>([]);
    const [saveState, setSaveState] = useState<'saved' | 'dirty' | 'saving' | 'error'>('saved');
    const [isSelecting, setIsSelecting] = useState(false);
    const [mounted, setMounted] = useState(false);
    const [isCreatingVar, setIsCreatingVar] = useState(false);
    const [newVarName, setNewVarName] = useState('');
    const [newVarIsRandom, setNewVarIsRandom] = useState(false);
    const [newVarMin, setNewVarMin] = useState('1');
    const [newVarMax, setNewVarMax] = useState('6');
    const workspaceRef = useRef<Blockly.Workspace | null>(null);
    const variablesRef = useRef(variables);
    const saveTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
    // The newest state of the workspace, with the squares and variables it belongs to.
    // Every change overwrites it, and a save always writes the newest one, so it never
    // writes an older snapshot than the one on screen. It is also what gets flushed when
    // the page or the square is left, since react-blockly may already have disposed the
    // workspace by then.
    type Snapshot = { squares: string[]; xml: string; logicJson: any[]; variables: { id: string, name: string, value: any }[] };
    const latestSnapshotRef = useRef<Snapshot | null>(null);
    const saveInFlightRef = useRef<Promise<boolean> | null>(null);
    const projectRef = useRef(project);
    projectRef.current = project;
    const saveProjectRef = useRef(saveProject);
    saveProjectRef.current = saveProject;

    const targetSquares = useMemo(() => {
        if (bulkMode) return selectedSquares;
        return selectedSquare ? [selectedSquare] : [];
    }, [bulkMode, selectedSquares, selectedSquare]);

    const targetSquaresRef = useRef(targetSquares);
    targetSquaresRef.current = targetSquares;
    const bulkModeRef = useRef(bulkMode);
    bulkModeRef.current = bulkMode;
    // The square (first of the selection) the current workspace was created for.
    const workspaceSquareRef = useRef<string | undefined>(undefined);

    // The piece list of the "onStep" block has to be known before a workspace is created.
    setCustomPieceTypes(project?.customPieces);

    // The square (single-select) or first of the selection (bulk mode) whose saved logic
    // seeds the workspace. Derived synchronously (rather than mirrored into state by an
    // effect) so that when BlocklyWorkspace remounts via `key` below, it mounts with the
    // right XML on the very first render, with no stale frame.
    const primarySquare = targetSquares[0];

    useEffect(() => {
        variablesRef.current = variables;
    }, [variables]);

    useEffect(() => {
        setMounted(true);
    }, []);

    // Bulk edit shows the first square's logic; these selected squares hold something else.
    const bulkDiffering = useMemo(
        () => findDifferingSquares(project?.squareLogic as any, bulkMode ? selectedSquares : []),
        [project?.squareLogic, bulkMode, selectedSquares]
    );

    const currentXml = primarySquare ? ((project?.squareLogic?.[primarySquare] as any)?.blocklyXml || '') : '';

    // Load a square's variables when it is opened. Only when the selection (or the project) is
    // first there: our own saves change `project` too and must not reset what is being edited.
    const hasProject = !!project;
    useEffect(() => {
        const logicDef = projectRef.current?.squareLogic?.[primarySquare ?? ''] as any;
        const loaded = primarySquare && logicDef ? (logicDef.variables || []) : [];
        // The ref is set here too (not only by the effect below): the new workspace reports its
        // first change right after this, and must not pick up the previous square's variables.
        variablesRef.current = loaded;
        setVariables(loaded);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [targetSquares.join(','), hasProject]);

    // Writes `snapshot` (default: the newest one) to the project. Saves never overlap: a call
    // waits for the running save, then saves what is newest. Resolves with whether it worked.
    const persist = useCallback(async (snapshot?: Snapshot | null, force = false): Promise<boolean> => {
        while (saveInFlightRef.current) {
            await saveInFlightRef.current;
        }

        const snap = snapshot ?? latestSnapshotRef.current;
        if (!snap || snap.squares.length === 0) return true; // nothing was edited

        // Already stored? (Compared with the project, not with an earlier snapshot, so opening
        // a square or a save that just finished never triggers another save.)
        const stored = projectRef.current?.squareLogic as Record<string, any> | undefined;
        const isStored = (square: string) => {
            const saved = stored?.[square];
            if (!saved) return snap.logicJson.length === 0 && snap.variables.length === 0;
            return saved.blocklyXml === snap.xml
                && JSON.stringify(saved.variables ?? []) === JSON.stringify(snap.variables)
                && JSON.stringify(saved.logic ?? []) === JSON.stringify(snap.logicJson);
        };

        // Bulk edit: the workspace shows the first square's logic. When nothing was edited
        // (the workspace was only opened, scrolled or zoomed) do not copy it over the other
        // squares, which may hold different logic. The user can still do that on purpose
        // ("Apply to all"), or by editing.
        if (!force && snap.squares.length > 1 && isStored(snap.squares[0])) {
            if (snap === latestSnapshotRef.current) setSaveState('saved');
            return true;
        }

        if (snap.squares.every(isStored)) {
            if (snap === latestSnapshotRef.current) setSaveState('saved');
            return true;
        }

        const run = (async () => {
            setSaveState('saving');
            try {
                // Built from the project as it is when the save runs, so a save that waited in
                // line does not overwrite what the one before it stored (other squares included).
                return await saveProjectRef.current(current => {
                    const updatedSquareLogic: Record<string, any> = { ...(current.squareLogic || {}) };
                    for (const squareId of snap.squares) {
                        updatedSquareLogic[squareId] = {
                            projectId,
                            squareId,
                            logic: snap.logicJson,
                            blocklyXml: snap.xml,
                            variables: snap.variables,
                            updatedAt: new Date(),
                            userId: current.userId,
                            createdAt: current.squareLogic?.[squareId]?.createdAt || new Date()
                        };
                    }
                    return { squareLogic: updatedSquareLogic as Record<string, SquareLogicDefinition> };
                });
            } catch (error) {
                console.error('Save failed:', error);
                return false;
            }
        })();

        saveInFlightRef.current = run;
        const ok = await run;
        saveInFlightRef.current = null;
        if (!ok) console.error('Save failed: project was not saved');

        // Edits that arrived while saving are picked up by the next debounce / flush.
        setSaveState(ok ? (latestSnapshotRef.current === snap ? 'saved' : 'dirty') : 'error');
        return ok;
    }, [projectId]);

    // Save what is pending when the selected square(s) change, when the tab is hidden or
    // closed, and when the page is left.
    const targetKey = targetSquares.join(',');
    useEffect(() => {
        const flush = () => {
            if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
            void persist(latestSnapshotRef.current);
        };
        const onVisibility = () => { if (document.visibilityState === 'hidden') flush(); };
        document.addEventListener('visibilitychange', onVisibility);
        window.addEventListener('pagehide', flush);
        return () => {
            document.removeEventListener('visibilitychange', onVisibility);
            window.removeEventListener('pagehide', flush);
            flush();
        };
    }, [targetKey, persist]);

    // Ask before leaving with edits that could not be saved.
    useEffect(() => {
        if (saveState === 'saved') return;
        const warn = (e: BeforeUnloadEvent) => { e.preventDefault(); e.returnValue = ''; };
        window.addEventListener('beforeunload', warn);
        return () => window.removeEventListener('beforeunload', warn);
    }, [saveState]);

    const generateLogicJson = (workspace: Blockly.Workspace) => {
        const logic: any[] = [];
        const processBlock = (block: Blockly.Block): any => {
            const blockDef = {
                id: block.type,
                type: block.type === 'on-step' || block.type === 'on-proximity' ? 'trigger' : 'effect',
                instanceId: block.id,
                socketValues: {} as any,
                childId: null as string | null
            };

            block.inputList.forEach(input => {
                input.fieldRow.forEach(field => {
                    const name = field.name;
                    if (name) {
                        blockDef.socketValues[name] = field.getValue();
                    }
                });
            });

            const nextBlock = block.getNextBlock();
            if (nextBlock) {
                blockDef.childId = nextBlock.id;
            }

            // 'if' blocks keep their THEN/ELSE branch bodies in statement inputs rather
            // than the main next-connection, so they need their own lookup.
            if (block.type === 'if') {
                const thenBlock = block.getInputTargetBlock('THEN');
                const elseBlock = block.getInputTargetBlock('ELSE');
                if (thenBlock) (blockDef as any).thenChildId = thenBlock.id;
                if (elseBlock) (blockDef as any).elseChildId = elseBlock.id;
            }

            return blockDef;
        };

        const allBlocks = workspace.getAllBlocks(false);
        allBlocks.forEach(block => {
            logic.push(processBlock(block));
        });

        return logic;
    };

    const onWorkspaceChange = useCallback((workspace: Blockly.Workspace) => {
        // Late events of a workspace that was already replaced must not be saved to the new square.
        if (workspaceRef.current && workspace !== workspaceRef.current) return;
        workspaceRef.current = workspace;
        const xml = Blockly.Xml.domToText(Blockly.Xml.workspaceToDom(workspace));
        const logicJson = generateLogicJson(workspace);
        const snapshot: Snapshot = { squares: targetSquaresRef.current, xml, logicJson, variables: variablesRef.current };
        latestSnapshotRef.current = snapshot;

        setSaveState(prev => (prev === 'saving' ? prev : 'dirty'));
        if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
        saveTimerRef.current = setTimeout(() => { void persist(snapshot); }, SAVE_DEBOUNCE_MS);
    }, [persist]);

    // The snapshot of what is on screen now. The newest workspace snapshot is only used when it
    // belongs to the square being edited: right after switching squares it can still be the previous
    // square's, and saving that to the new square would copy its blocks over.
    const currentSnapshot = (variablesOverride?: Snapshot['variables']): Snapshot => {
        const squares = targetSquaresRef.current;
        const base = latestSnapshotRef.current;
        const usable = !!base && base.squares[0] === squares[0];
        const storedDef = projectRef.current?.squareLogic?.[squares[0] ?? ''] as any;
        return {
            squares,
            xml: usable ? base!.xml : (storedDef?.blocklyXml ?? ''),
            logicJson: usable ? base!.logicJson : (storedDef?.logic ?? []),
            variables: variablesOverride ?? (usable ? base!.variables : (storedDef?.variables ?? [])),
        };
    };

    // Variables are saved together with the blocks, from the newest snapshot (so adding a
    // variable does not blank the square's logic).
    const saveVariables = (updated: { id: string, name: string, value: any }[]) => {
        variablesRef.current = updated;
        setVariables(updated);
        const snapshot = currentSnapshot(updated);
        latestSnapshotRef.current = snapshot;
        setSaveState('dirty');
        void persist(snapshot);
    };

    const createVariable = () => {
        if (!newVarName) return;
        const id = `var-${Date.now()}`;
        const entry: { id: string, name: string, value: any, isRandom?: boolean, min?: number, max?: number } =
            { id, name: newVarName, value: 0 };
        if (newVarIsRandom) {
            entry.isRandom = true;
            entry.min = Number(newVarMin) || 0;
            entry.max = Number(newVarMax) || 0;
        }
        saveVariables([...variables, entry]);
        setNewVarName('');
        setNewVarIsRandom(false);
        setNewVarMin('1');
        setNewVarMax('6');
        setIsCreatingVar(false);
    };

    const deleteVariable = (id: string) => {
        saveVariables(variables.filter(v => v.id !== id));
    };

    // ─── AI Tool Registration ───
    const squareToolHandlers = useMemo(() => ({
        get_square_logic: async (args: Record<string, any>) => {
            if (!project) return JSON.stringify({ error: 'No project' });
            const logic = project.squareLogic?.[args.squareId];
            if (!logic) return JSON.stringify({ blocks: [], variables: [], note: 'No logic defined for this square' });
            return JSON.stringify({
                squareId: args.squareId,
                logic: (logic as any).logic || [],
                variables: (logic as any).variables || [],
                hasBlocklyXml: !!(logic as any).blocklyXml
            });
        },
        add_square_block: async (args: Record<string, any>) => {
            const squareId: string | undefined = args.squareId;
            if (!squareId) return JSON.stringify({ error: 'squareId is required' });

            // Which square's workspace has to be on screen: in bulk mode the blocks go to every
            // selected square, so the square must be one of them.
            let expectedPrimary = targetSquaresRef.current[0];
            if (bulkModeRef.current) {
                if (!targetSquaresRef.current.includes(squareId)) {
                    return JSON.stringify({ error: `Bulk edit is on and ${squareId} is not one of the selected squares` });
                }
            } else {
                expectedPrimary = squareId;
                if (targetSquaresRef.current[0] !== squareId) setSelectedSquare(squareId);
            }

            // Wait until the workspace of that square exists. A block added earlier would land in
            // the previous square's workspace, which is thrown away (or saved to the wrong square).
            const deadline = Date.now() + 4000;
            while (Date.now() < deadline) {
                if (workspaceRef.current && workspaceSquareRef.current === expectedPrimary && targetSquaresRef.current[0] === expectedPrimary) break;
                await new Promise(resolve => setTimeout(resolve, 50));
            }
            if (!workspaceRef.current || workspaceSquareRef.current !== expectedPrimary) {
                return JSON.stringify({ error: `The workspace for ${squareId} did not load` });
            }

            spawnBlock(args.blockType);
            // Apply socket values if provided
            if (args.socketValues && workspaceRef.current) {
                const ws = workspaceRef.current;
                const allBlocks = ws.getAllBlocks(false);
                const lastBlock = allBlocks[allBlocks.length - 1];
                if (lastBlock) {
                    for (const [key, value] of Object.entries(args.socketValues)) {
                        const field = lastBlock.getField(key);
                        if (field) field.setValue(value as string);
                    }
                    return JSON.stringify({ success: true, blockId: lastBlock.id });
                }
            }
            return JSON.stringify({ success: true });
        },
        remove_square_block: async (args: Record<string, any>) => {
            if (!workspaceRef.current) return JSON.stringify({ error: 'Workspace not ready' });
            const block = workspaceRef.current.getBlockById(args.blockId);
            if (block) {
                block.dispose(true);
                return JSON.stringify({ success: true });
            }
            return JSON.stringify({ error: 'Block not found' });
        },
        update_square_block_sockets: async (args: Record<string, any>) => {
            if (!workspaceRef.current) return JSON.stringify({ error: 'Workspace not ready' });
            const block = workspaceRef.current.getBlockById(args.blockId);
            if (!block) return JSON.stringify({ error: 'Block not found' });
            for (const [key, value] of Object.entries(args.socketValues)) {
                const field = block.getField(key);
                if (field) field.setValue(value as string);
            }
            return JSON.stringify({ success: true });
        },
        connect_square_blocks: async (args: Record<string, any>) => {
            if (!workspaceRef.current) return JSON.stringify({ error: 'Workspace not ready' });
            const parent = workspaceRef.current.getBlockById(args.parentBlockId);
            const child = workspaceRef.current.getBlockById(args.childBlockId);
            if (!parent || !child) return JSON.stringify({ error: 'Block not found' });
            const nextConn = parent.nextConnection;
            const prevConn = child.previousConnection;
            if (nextConn && prevConn) {
                nextConn.connect(prevConn);
                return JSON.stringify({ success: true });
            }
            return JSON.stringify({ error: 'Blocks cannot be connected' });
        },
        create_square_variable: async (args: Record<string, any>) => {
            const id = `var-${Date.now()}`;
            const entry: { id: string, name: string, value: any, isRandom?: boolean, min?: number, max?: number } =
                { id, name: args.name, value: 0 };
            if (args.isRandom) {
                entry.isRandom = true;
                entry.min = Number(args.min) || 0;
                entry.max = Number(args.max) || 0;
            }
            saveVariables([...variables, entry]);
            return JSON.stringify({ success: true, variableId: id });
        },
        delete_square_variable: async (args: Record<string, any>) => {
            saveVariables(variables.filter(v => v.id !== args.variableId));
            return JSON.stringify({ success: true });
        },
    }), [project, selectedSquare, variables, currentXml, persist]);

    useAIToolRegistration(squareToolHandlers);

    const spawnBlock = (type: string, x?: number, y?: number) => {
        if (!workspaceRef.current) return;
        const ws = workspaceRef.current as Blockly.WorkspaceSvg;
        const block = ws.newBlock(type) as Blockly.BlockSvg;
        block.initSvg();
        block.render();
        if (x !== undefined && y !== undefined) {
            const workspacePoint = Blockly.utils.svgMath.screenToWsCoordinates(
                ws,
                new Blockly.utils.Coordinate(x, y)
            );
            block.moveTo(workspacePoint);
        } else {
            block.moveBy(100, 100);
        }
    };

    const handleDragStart = (e: React.DragEvent, template: BlockTemplate) => {
        e.dataTransfer.setData('blockType', template.id);
        e.dataTransfer.effectAllowed = 'move';

        const ghost = document.createElement('div');
        ghost.style.position = 'absolute';
        ghost.style.top = '-1000px';
        ghost.style.left = '-1000px';
        ghost.style.width = `${template.width}px`;
        ghost.style.height = '48px';
        ghost.style.backgroundColor = template.color;
        ghost.style.color = 'rgba(0,0,0,0.7)';
        ghost.style.borderRadius = '12px';
        ghost.style.display = 'flex';
        ghost.style.alignItems = 'center';
        ghost.style.padding = '0 16px';
        ghost.style.fontFamily = 'sans-serif';
        ghost.style.fontWeight = '900';
        ghost.style.fontSize = '12px';
        ghost.style.textTransform = 'uppercase';
        ghost.style.boxShadow = '0 20px 25px -5px rgb(0 0 0 / 0.5)';
        ghost.style.borderBottom = '4px solid rgba(0,0,0,0.2)';
        ghost.innerText = template.label;

        document.body.appendChild(ghost);
        e.dataTransfer.setDragImage(ghost, 24, 24);
        setTimeout(() => document.body.removeChild(ghost), 0);
    };

    const handleDragOver = (e: React.DragEvent) => {
        e.preventDefault();
        e.dataTransfer.dropEffect = 'move';
    };

    const handleDrop = (e: React.DragEvent) => {
        e.preventDefault();
        const blockType = e.dataTransfer.getData('blockType');
        if (blockType) {
            spawnBlock(blockType, e.clientX, e.clientY);
        }
    };

    if (loading || !mounted) {
        return (
            <div className="h-screen flex flex-col items-center justify-center bg-[#0f1115] text-white">
                <Loader2 className="w-8 h-8 animate-spin text-blue-500 mb-4" />
                <p className="font-bold uppercase tracking-widest text-xs animate-pulse">Loading Workspace</p>
            </div>
        );
    }

    if (!project) return null;

    return (
        <SmallScreenNotice>
        <div className="flex h-screen w-full bg-[#0f1115] text-white overflow-hidden font-sans">
            <div className="w-[60px] border-r border-white/5 bg-[#161920] flex flex-col items-center py-6 gap-8 z-30">
                <button data-tutorial-target="nav-project-overview" onClick={async () => {
                    if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
                    const saved = await persist(latestSnapshotRef.current);
                    if (!saved && !window.confirm('Your changes could not be saved. Leave anyway?')) return;
                    router.push(`/editor/${projectId}`);
                }} className="p-2 bg-white/5 rounded-xl text-white/50 hover:text-white hover:bg-white/10 transition-all active:scale-95 duration-200">
                    <ChevronLeft size={20} />
                </button>
                {(['trigger', 'effects', 'variables'] as const).map(cat => (
                    <button
                        key={cat}
                        onClick={() => setActiveCategory(cat)}
                        className={`text-[10px] uppercase font-black transition-all duration-300 ${activeCategory === cat ? 'text-blue-400 scale-110' : 'text-stone-500 hover:text-stone-300 hover:scale-105'}`}
                        style={{ writingMode: 'vertical-rl', transform: 'rotate(180deg)' }}
                    >
                        {cat}
                    </button>
                ))}
                <div className="mt-auto mb-4">
                    <button
                        onClick={() => {
                            if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
                            void persist(latestSnapshotRef.current);
                        }}
                        disabled={saveState === 'saving'}
                        title={saveState === 'error' ? 'Saving failed. Click to try again.' : 'Save'}
                        className={`p-3 rounded-xl transition-all duration-300 active:scale-90 ${
                            saveState === 'saving' ? 'text-amber-500 bg-amber-500/10'
                            : saveState === 'error' ? 'text-red-400 bg-red-500/10 hover:bg-red-500/20'
                            : saveState === 'dirty' ? 'text-amber-400 hover:bg-white/5'
                            : 'text-stone-500 hover:text-white hover:bg-white/5'
                        }`}
                    >
                        <Save size={20} className={saveState === 'saving' ? 'animate-pulse' : ''} />
                        <span className="text-[10px] block mt-1 font-bold text-center">
                            {saveState === 'saving' ? 'SAVING' : saveState === 'error' ? 'RETRY' : saveState === 'dirty' ? 'SAVE' : 'SAVED'}
                        </span>
                    </button>
                </div>
            </div>

            <div className="w-[340px] border-r border-white/5 bg-[#12141a] flex flex-col z-20 shadow-xl overflow-y-auto custom-scrollbar">
                <div className="p-6 border-b border-white/5">
                    <h2 className="text-xl font-black text-white/90">{activeCategory.toUpperCase()}</h2>
                    <p className="text-xs text-stone-500 mt-1 uppercase tracking-widest font-bold">Block Palette</p>
                </div>
                <div className="p-4 flex-1 overflow-y-auto custom-scrollbar">
                    {activeCategory === 'variables' ? (
                        <div className="space-y-6">
                            {variables.map(v => (
                                <div key={v.id} className="group relative bg-white/5 p-4 rounded-xl border border-white/10">
                                    <span className="text-orange-400 font-bold">{v.name}</span>
                                    {v.isRandom && (
                                        <span className="ml-2 text-[10px] font-bold text-fuchsia-400 uppercase tracking-wider">
                                            🎲 {v.min}-{v.max}
                                        </span>
                                    )}
                                    <button onClick={(e) => { e.stopPropagation(); deleteVariable(v.id); }} className="absolute -top-2 -right-2 p-1 bg-red-500 rounded-full text-white opacity-0 group-hover:opacity-100 transition-opacity z-10">
                                        <X size={12} />
                                    </button>
                                </div>
                            ))}
                            {isCreatingVar ? (
                                <div className="bg-white/5 p-4 rounded-xl border border-white/10 flex flex-col gap-3">
                                    <input autoFocus value={newVarName} onChange={e => setNewVarName(e.target.value)} onKeyDown={e => e.key === 'Enter' && createVariable()} placeholder="Variable name..." className="bg-black/40 border border-white/10 rounded-lg px-3 py-2 text-sm focus:outline-none" />
                                    <label className="flex items-center gap-2 text-xs text-stone-400 font-bold cursor-pointer">
                                        <input type="checkbox" checked={newVarIsRandom} onChange={e => setNewVarIsRandom(e.target.checked)} />
                                        🎲 Random number (rerolls every time it's used)
                                    </label>
                                    {newVarIsRandom && (
                                        <div className="flex gap-2">
                                            <input value={newVarMin} onChange={e => setNewVarMin(e.target.value)} placeholder="Min" type="number" className="w-1/2 bg-black/40 border border-white/10 rounded-lg px-3 py-2 text-sm focus:outline-none" />
                                            <input value={newVarMax} onChange={e => setNewVarMax(e.target.value)} placeholder="Max" type="number" className="w-1/2 bg-black/40 border border-white/10 rounded-lg px-3 py-2 text-sm focus:outline-none" />
                                        </div>
                                    )}
                                    <button onClick={createVariable} className="py-2 bg-orange-500 rounded-lg text-xs font-bold">Create</button>
                                    <button onClick={() => { setIsCreatingVar(false); setNewVarIsRandom(false); }} className="py-2 border border-white/10 rounded-lg text-xs font-bold">Cancel</button>
                                </div>
                            ) : (
                                <button onClick={() => setIsCreatingVar(true)} className="w-full py-4 border-2 border-dashed border-white/10 rounded-xl text-stone-500 font-bold hover:border-orange-500/50 hover:text-orange-500 transition-all">+ New Variable</button>
                            )}
                        </div>
                    ) : (
                        <div className="space-y-4">
                            {BLOCK_TEMPLATES.filter(t => t.category === activeCategory).map(template => (
                                <button
                                    key={template.id}
                                    draggable
                                    onDragStart={(e) => handleDragStart(e, template)}
                                    onClick={() => spawnBlock(template.id)}
                                    className="w-full text-left group relative cursor-grab active:cursor-grabbing transition-all duration-300 animate-in fade-in slide-in-from-left-4"
                                >
                                    <div
                                        className="h-12 rounded-xl px-4 flex items-center shadow-lg transition-all duration-300 group-hover:scale-[1.03] group-hover:shadow-blue-500/20 border-b-4 border-black/20 group-active:scale-95"
                                        style={{ backgroundColor: template.color }}
                                    >
                                        <span className="font-black text-[11px] text-black/70 uppercase tracking-tight">{template.label}</span>
                                    </div>
                                    <div className="mt-1 px-1">
                                        <p className="text-[10px] text-stone-500 leading-tight">{template.description}</p>
                                    </div>
                                </button>
                            ))}
                        </div>
                    )}
                </div>
            </div>

            <div className="flex-1 relative bg-[#0c0e12]">
                <div className="absolute top-4 left-4 z-[60] flex gap-2">
                    <div className="bg-blue-500/20 text-blue-400 px-3 py-1 rounded-full text-[10px] font-black border border-blue-500/30 uppercase tracking-widest leading-none flex items-center">
                        {bulkMode ? 'Squares:' : 'Square:'}
                        <span className="ml-2 bg-blue-500 text-white px-1.5 rounded">
                            {bulkMode
                                ? (selectedSquares.length > 0 ? `${selectedSquares.length} selected` : 'None')
                                : (selectedSquare || 'None')}
                        </span>
                    </div>
                    <button onClick={() => setIsSelecting(!isSelecting)} className={`px-3 py-1 rounded-full text-[10px] font-black uppercase tracking-widest transition-all ${isSelecting ? 'bg-amber-500 text-white shadow-[0_0_15px_rgba(245,158,11,0.5)] scale-105' : 'bg-white/5 text-stone-500 hover:text-white hover:bg-white/10 border border-white/10'}`}>
                        {isSelecting ? 'Click a square on board...' : (bulkMode ? 'Select Squares' : 'Select Square')}
                    </button>
                    <button
                        onClick={() => {
                            setBulkMode(!bulkMode);
                            if (!bulkMode && selectedSquare) {
                                setSelectedSquares([selectedSquare]);
                            }
                        }}
                        className={`px-3 py-1 rounded-full text-[10px] font-black uppercase tracking-widest transition-all ${bulkMode ? 'bg-purple-500 text-white shadow-[0_0_15px_rgba(168,85,247,0.5)] scale-105' : 'bg-white/5 text-stone-500 hover:text-white hover:bg-white/10 border border-white/10'}`}
                    >
                        {bulkMode ? 'Bulk Edit: On' : 'Bulk Edit'}
                    </button>
                </div>

                {bulkMode && !isSelecting && bulkDiffering.length > 0 && (
                    <div className="absolute top-14 left-4 z-[60] max-w-md flex flex-col gap-2 rounded-xl border border-amber-500/40 bg-amber-500/10 p-3 text-xs font-bold text-amber-300 backdrop-blur-sm" role="alert">
                        <p>{t('bulkDifferentLogic', { count: bulkDiffering.length })}</p>
                        <button
                            onClick={() => {
                                if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
                                void persist(currentSnapshot(), true);
                            }}
                            className="self-start rounded-lg bg-amber-500 px-3 py-1 text-[10px] font-black uppercase tracking-widest text-black hover:bg-amber-400 transition-colors"
                        >
                            {t('bulkApplyToAll')}
                        </button>
                    </div>
                )}

                <div
                    className="w-full h-full blockly-parent custom-blockly"
                    onDragOver={handleDragOver}
                    onDrop={handleDrop}
                >
                    <BlocklyWorkspace
                        key={primarySquare || 'none'}
                        toolboxConfiguration={{ kind: 'categoryToolbox', contents: [] }}
                        workspaceConfiguration={{
                            grid: { spacing: 25, length: 1, colour: '#ffffff05', snap: true },
                            renderer: 'custom_renderer',
                            theme: 'custom_dark',
                            zoom: { controls: true, wheel: true, startScale: 1.0, maxScale: 3, minScale: 0.3, scaleSpeed: 1.2 },
                            move: { scrollbars: true, drag: true, wheel: true }
                        }}
                        className="w-full h-full"
                        initialXml={currentXml}
                        onWorkspaceChange={onWorkspaceChange}
                        onInject={(ws) => {
                            workspaceRef.current = ws;
                            workspaceSquareRef.current = targetSquaresRef.current[0];
                        }}
                        onDispose={(ws) => {
                            if (workspaceRef.current === ws) {
                                workspaceRef.current = null;
                                workspaceSquareRef.current = undefined;
                            }
                        }}
                    />
                </div>

                {((bulkMode ? selectedSquares.length === 0 : !selectedSquare) || isSelecting) && (
                    <div className="absolute inset-0 z-50 bg-[#0f1115]/95 backdrop-blur-md flex flex-col items-center justify-center p-8 animate-in fade-in zoom-in-95 duration-500 ease-out">
                        <div className="mb-8 text-center animate-in slide-in-from-top-8 duration-700 delay-100">
                            <h1 className="text-4xl font-black text-white mb-2 tracking-tighter">SELECT SQUARE TO EDIT</h1>
                            <p className="text-stone-500 text-sm font-bold uppercase tracking-widest">{project.name}</p>
                        </div>

                        <div
                            className="bg-[#161920] p-10 rounded-[3rem] shadow-2xl border border-white/5 animate-in slide-in-from-bottom-12 duration-700 delay-200"
                            style={{
                                display: 'grid',
                                gridTemplateColumns: `repeat(${project?.cols || 8}, minmax(0, 1fr))`,
                                gap: '12px'
                            }}
                        >
                            {project && Array.from({ length: project.rows * project.cols }).map((_, i) => {
                                const row = project.rows - 1 - Math.floor(i / project.cols);
                                const col = i % project.cols;
                                const id = String.fromCharCode(97 + col) + (row + 1);
                                const coordId = `${col},${row}`;
                                const isCoordActive = project.activeSquares?.includes(coordId);
                                const isAlgebraicActive = project.activeSquares?.includes(id);
                                const isActive = (project.activeSquares && project.activeSquares.length > 0)
                                    ? (isCoordActive || isAlgebraicActive)
                                    : true;
                                const isSelected = bulkMode ? selectedSquares.includes(id) : selectedSquare === id;

                                return (
                                    <button
                                        key={id}
                                        onClick={() => {
                                            if (bulkMode) {
                                                setSelectedSquares(prev =>
                                                    prev.includes(id) ? prev.filter(s => s !== id) : [...prev, id]
                                                );
                                            } else {
                                                setSelectedSquare(id);
                                                setIsSelecting(false);
                                            }
                                        }}
                                        className={`
                                                w-14 h-14 rounded-xl transition-all duration-200 flex items-center justify-center relative group
                                                ${isActive ? 'bg-white/5 hover:bg-white/20 hover:scale-105 active:scale-95' : 'bg-black/40 opacity-30 cursor-not-allowed'}
                                                ${isSelected ? 'ring-4 ring-blue-500 bg-blue-500/20' : ''}
                                            `}
                                        disabled={!isActive}
                                    >
                                        <span className={`text-[11px] font-black uppercase tracking-tighter ${isSelected ? 'text-blue-400' : 'text-stone-600 group-hover:text-stone-400'}`}>
                                            {id}
                                        </span>
                                    </button>
                                );
                            })}
                        </div>
                        {bulkMode ? (
                            <button
                                onClick={() => setIsSelecting(false)}
                                disabled={selectedSquares.length === 0}
                                className="mt-8 px-6 py-3 bg-purple-500 hover:bg-purple-600 disabled:opacity-30 disabled:cursor-not-allowed rounded-xl text-white font-bold transition-all"
                            >
                                Edit {selectedSquares.length} Square{selectedSquares.length === 1 ? '' : 's'}
                            </button>
                        ) : selectedSquare && (
                            <button
                                onClick={() => setIsSelecting(false)}
                                className="mt-8 px-6 py-3 bg-white/5 hover:bg-white/10 rounded-xl text-stone-400 hover:text-white font-bold transition-all border border-white/10"
                            >
                                Cancel Selection
                            </button>
                        )}
                    </div>
                )}
            </div>
            <style jsx global>{`
                .blocklyToolboxDiv { display: none !important; }
                .blocklyMainBackground { fill: #0c0e12 !important; }
                .blocklyFlyout { display: none !important; }
                .custom-blockly .blocklyWorkspace { background-color: #0c0e12; }
                .blocklyPathLight, .blocklyPathDark { display: none !important; }
                .blocklyPath { stroke-width: 1px !important; stroke: rgba(0,0,0,0.2) !important; }
                .blocklyZoom { left: 24px !important; bottom: 24px !important; right: auto !important; }
                .blocklyTrash { left: 24px !important; bottom: 100px !important; right: auto !important; }
                .blocklyNavigationControlGroup { left: 24px !important; bottom: 180px !important; right: auto !important; }
                .custom-scrollbar::-webkit-scrollbar { width: 4px; }
                .custom-scrollbar::-webkit-scrollbar-track { background: transparent; }
                .custom-scrollbar::-webkit-scrollbar-thumb { background: rgba(255, 255, 255, 0.05); border-radius: 10px; }
            `}</style>
        </div>
        </SmallScreenNotice>
    );
}
