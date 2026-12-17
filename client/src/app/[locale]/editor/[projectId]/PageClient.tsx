'use client';

import { useEffect, useRef, useState } from 'react';
import { useAuth } from '@/context/AuthContext';
import { useRouter } from '@/i18n/navigation';
import { useTranslations } from 'next-intl';
import { Project } from '@/types/Project';
import { useProject } from '@/hooks/useProject';
import { Loader2, Pencil, Check, X, Gamepad2, Globe, Download } from 'lucide-react';
import BoardPreviewWrapper from '@/components/editor/BoardPreviewWrapper';
import ExportVariantModal from '@/components/editor/ExportVariantModal';
import { useSocket, useSocketConnection } from '@/context/SocketContext';
import { toast } from 'sonner';

import type { Socket } from 'socket.io-client';

interface PageClientProps {
    projectId: string;
}

export default function PageClient({ projectId }: PageClientProps) {
    const t = useTranslations('ProjectView');
    const { user, loading: authLoading } = useAuth();
    const router = useRouter();
    const socket = useSocket();
    const isConnected = useSocketConnection();

    const {
        project,
        loading,
        saveProject,
        isSaving,
        isGuest
    } = useProject(projectId);

    // Edit states
    const [isEditingName, setIsEditingName] = useState(false);
    const [isEditingDescription, setIsEditingDescription] = useState(false);
    const [editedName, setEditedName] = useState('');
    const [editedDescription, setEditedDescription] = useState('');

    // Export modal state
    const [showExportModal, setShowExportModal] = useState(false);

    // Sync edited fields when project loads
    useEffect(() => {
        if (project) {
            setEditedName(project.name);
            setEditedDescription(project.description || '');
        }
    }, [project]);

    // Socket listener for room creation - auto-join the game
    useEffect(() => {
        if (!socket) {
            console.log('⚠️ Socket not available for listeners');
            return;
        }

        console.log('✅ Setting up room_created listener');

        const onRoomCreated = (data: { roomId: string, isCustom: boolean }) => {
            console.log('📥 room_created event received:', data);
            if (data.isCustom && project) {
                console.log('✅ Navigating to custom game with room:', data.roomId);
                // Redirect to the editor's play page which handles custom data correctly
                router.push(`/editor/${projectId}/play?roomId=${data.roomId}&mode=online`);
            } else {
                console.warn('⚠️ Not navigating - isCustom:', data.isCustom, 'project:', !!project);
            }
        };

        socket.on("room_created", onRoomCreated);
        return () => {
            console.log('🧹 Cleaning up room_created listener');
            socket.off("room_created", onRoomCreated);
        };
    }, [socket, router, projectId, project]);

    const handleSaveInfo = async () => {
        if (!project) return;
        const success = await saveProject({
            name: editedName.trim() || project.name,
            description: editedDescription.trim(),
        });

        if (success) {
            setIsEditingName(false);
            setIsEditingDescription(false);
        }
    };

    const handlePlayOnline = () => {
        console.log('🎮 Play Online clicked');

        if (!socket || !isConnected) {
            toast.error("Connecting to server... please wait and try again.");
            return;
        }

        if (!project) {
            console.error('❌ No project loaded');
            toast.error("Project still loading, please wait.");
            return;
        }

        emitCreateRoom(socket, serializedProject!);
    };

    // Serialize project
    const serializedProject = project ? {
        ...project,
        createdAt: project.createdAt instanceof Date ? project.createdAt.toISOString() : project.createdAt,
        updatedAt: project.updatedAt instanceof Date ? project.updatedAt.toISOString() : project.updatedAt,
        customPieces: project.customPieces.map(pc => ({
            ...pc,
            createdAt: pc.createdAt instanceof Date ? pc.createdAt.toISOString() : pc.createdAt,
            updatedAt: pc.updatedAt instanceof Date ? pc.updatedAt.toISOString() : pc.updatedAt,
        }))
    } : null;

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
            {/* Board display area */}
            <div className="pt-24 pb-32 px-4">
                <div className="container mx-auto max-w-4xl">
                    <div className="mb-12">
                        {/* Name Section */}
                        <div className="group relative flex items-center gap-4 mb-2">
                            {isEditingName ? (
                                <div className="flex items-center gap-2 w-full max-w-2xl">
                                    <input
                                        type="text"
                                        className="min-w-0 text-3xl sm:text-4xl font-black bg-stone-100 dark:bg-stone-800 px-4 py-2 rounded-2xl outline-none ring-2 ring-accent focus:ring-4 transition-all w-full"
                                        value={editedName}
                                        onChange={(e) => setEditedName(e.target.value)}
                                        onKeyDown={(e) => e.key === 'Enter' && handleSaveInfo()}
                                        autoFocus
                                    />
                                    <button
                                        onClick={handleSaveInfo}
                                        disabled={isSaving}
                                        className="p-3 bg-green-500 hover:bg-green-600 text-white rounded-xl transition-colors shadow-lg shadow-green-500/20"
                                    >
                                        {isSaving ? <Loader2 className="w-6 h-6 animate-spin" /> : <Check className="w-6 h-6" />}
                                    </button>
                                    <button
                                        onClick={() => {
                                            setIsEditingName(false);
                                            setEditedName(project.name);
                                        }}
                                        className="p-3 bg-stone-200 dark:bg-stone-700 hover:bg-stone-300 dark:hover:bg-stone-600 text-stone-600 dark:text-stone-300 rounded-xl transition-colors"
                                    >
                                        <X className="w-6 h-6" />
                                    </button>
                                </div>
                            ) : (
                                <>
                                    <h1 className="min-w-0 break-words text-4xl sm:text-5xl font-black text-stone-900 dark:text-white tracking-tight">
                                        {project.name}
                                    </h1>
                                    <button
                                        onClick={() => setIsEditingName(true)}
                                        className="pointer-fine:opacity-0 pointer-fine:group-hover:opacity-100 pointer-fine:focus-visible:opacity-100 p-2 text-stone-400 hover:text-accent hover:bg-accent/10 rounded-lg transition-all"
                                        title={t('editName')}
                                    >
                                        <Pencil size={20} />
                                    </button>
                                </>
                            )}
                        </div>

                        {/* Description Section */}
                        <div className="group relative flex items-start gap-4">
                            {isEditingDescription ? (
                                <div className="flex items-start gap-2 w-full max-w-2xl mt-4">
                                    <textarea
                                        className="text-lg text-stone-600 dark:text-stone-400 bg-stone-100 dark:bg-stone-800 px-4 py-3 rounded-2xl outline-none ring-2 ring-accent focus:ring-4 transition-all w-full min-h-[100px] resize-none"
                                        value={editedDescription}
                                        onChange={(e) => setEditedDescription(e.target.value)}
                                        placeholder={t('placeholderDescription')}
                                        autoFocus
                                    />
                                    <div className="flex flex-col gap-2">
                                        <button
                                            onClick={handleSaveInfo}
                                            disabled={isSaving}
                                            className="p-3 bg-green-500 hover:bg-green-600 text-white rounded-xl transition-colors shadow-lg shadow-green-500/20"
                                        >
                                            {isSaving ? <Loader2 className="w-5 h-5 animate-spin" /> : <Check className="w-5 h-5" />}
                                        </button>
                                        <button
                                            onClick={() => {
                                                setIsEditingDescription(false);
                                                setEditedDescription(project.description || '');
                                            }}
                                            className="p-3 bg-stone-200 dark:bg-stone-700 hover:bg-stone-300 dark:hover:bg-stone-600 text-stone-600 dark:text-stone-300 rounded-xl transition-colors"
                                        >
                                            <X className="w-5 h-5" />
                                        </button>
                                    </div>
                                </div>
                            ) : (
                                <>
                                    <p className="min-w-0 break-words text-xl text-stone-600 dark:text-white/60 font-medium max-w-2xl leading-relaxed">
                                        {project.description || <span className="italic opacity-50">{t('placeholderDescription')}</span>}
                                    </p>
                                    <button
                                        onClick={() => setIsEditingDescription(true)}
                                        className="pointer-fine:opacity-0 pointer-fine:group-hover:opacity-100 pointer-fine:focus-visible:opacity-100 p-2 mt-1 text-stone-400 hover:text-accent hover:bg-accent/10 rounded-lg transition-all shrink-0"
                                        title={t('editDescription')}
                                    >
                                        <Pencil size={18} />
                                    </button>
                                </>
                            )}
                        </div>
                    </div>

                    {/* Board Preview */}
                    <div className="mt-12 flex flex-col items-center gap-6">
                        {/* Action Buttons */}
                        <div className="flex flex-wrap gap-3 sm:gap-4 w-full max-w-2xl">
                            {/* Play Online - Primary */}
                            <button
                                onClick={handlePlayOnline}
                                disabled={!socket || !isConnected || !project}
                                className="flex-1 min-w-0 basis-full sm:basis-0 group relative inline-flex items-center justify-center gap-3 px-6 sm:px-8 py-4 sm:py-5 bg-linear-to-r from-amber-500 to-orange-500 text-white rounded-xl font-bold text-lg hover:from-amber-600 hover:to-orange-600 hover:scale-[1.02] active:scale-[0.98] transition-all disabled:opacity-50 disabled:cursor-not-allowed disabled:hover:scale-100"
                            >
                                {!socket || !isConnected ? (
                                    <>
                                        <Loader2 size={24} className="animate-spin" />
                                        <span>Connecting...</span>
                                    </>
                                ) : (
                                    <>
                                        <Globe size={24} />
                                        <span>Play with Friends</span>
                                    </>
                                )}
                            </button>

                            {/* Play Local - Secondary */}
                            <button
                                onClick={() => router.push(`/editor/${projectId}/play?mode=local`)}
                                className="flex-1 min-w-0 inline-flex items-center justify-center gap-3 px-6 sm:px-8 py-4 sm:py-5 bg-stone-200 dark:bg-stone-800 text-stone-900 dark:text-white rounded-xl font-bold text-lg hover:bg-stone-300 dark:hover:bg-stone-700 hover:scale-[1.02] active:scale-[0.98] transition-all"
                            >
                                <Gamepad2 size={24} />
                                <span>Play Local</span>
                            </button>

                            {/* Export - Tertiary */}
                            <button
                                onClick={() => setShowExportModal(true)}
                                className="inline-flex items-center justify-center gap-3 px-6 py-4 sm:py-5 bg-stone-100 dark:bg-stone-900 text-stone-600 dark:text-stone-400 rounded-xl font-bold text-lg hover:bg-stone-200 dark:hover:bg-stone-700 hover:text-stone-900 dark:hover:text-white hover:scale-[1.02] active:scale-[0.98] transition-all border border-stone-200 dark:border-stone-700"
                                title={t('exportButton')}
                            >
                                <Download size={22} />
                            </button>
                        </div>

                        <ScaledBoardPreview project={project} />
                    </div>
                </div>
            </div>

            {/* Export Modal */}
            {showExportModal && project && (
                <ExportVariantModal
                    project={project}
                    onClose={() => setShowExportModal(false)}
                />
            )}

        </div>
    );
}

// The board preview has a fixed size in pixels (squares of 60px). Shrinks it to fit narrow screens.
const PREVIEW_SQUARE_SIZE = 60;
const PREVIEW_PADDING = 32;

function ScaledBoardPreview({ project }: { project: Project }) {
    const containerRef = useRef<HTMLDivElement>(null);
    const [available, setAvailable] = useState<number | null>(null);

    useEffect(() => {
        const el = containerRef.current;
        if (!el) return;
        const update = () => setAvailable(el.clientWidth);
        update();
        const observer = new ResizeObserver(update);
        observer.observe(el);
        return () => observer.disconnect();
    }, []);

    const naturalWidth = (project.gridType === 'hex'
        ? Math.max(project.rows, project.cols) * 1.5
        : project.cols) * PREVIEW_SQUARE_SIZE + PREVIEW_PADDING;
    const naturalHeight = (project.gridType === 'hex'
        ? Math.max(project.rows, project.cols) * 1.5
        : project.rows) * PREVIEW_SQUARE_SIZE + PREVIEW_PADDING;
    const scale = available ? Math.min(1, available / naturalWidth) : 1;
    const height = Math.max(600, naturalHeight) * scale;

    return (
        <div ref={containerRef} className="w-full min-w-0 relative z-10 overflow-hidden" style={{ height }}>
            <div style={{ width: naturalWidth, height: Math.max(600, naturalHeight), transform: `scale(${scale})`, transformOrigin: 'top left', marginLeft: Math.max(0, ((available ?? naturalWidth) - naturalWidth * scale) / 2) }}>
                <BoardPreviewWrapper board={project as any} />
            </div>
        </div>
    );
}

function emitCreateRoom(socket: Socket, serializedData: Record<string, unknown>) {
    console.log('📤 Emitting create_room event');
    socket.emit("create_room", { customData: serializedData });
}
