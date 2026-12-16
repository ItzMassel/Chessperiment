import { useState, useEffect, useCallback, useRef } from 'react';
import { toast } from 'sonner';
import { useAuth } from '@/context/AuthContext';
import { useRouter } from '@/i18n/navigation';
import { Project } from '@/types/Project';
import { getProjectAction, saveProjectAction, saveProjectBoardAction } from '@/app/actions/editor';
import { getMarketplaceProjectAction } from '@/app/actions/marketplace';
import { LocalProjectStore } from '@/lib/local-persistence';

export interface UseProjectOptions {
    suppressRedirect?: boolean;
    fromMarketplace?: boolean;
}

export function useProject(projectId: string, options: UseProjectOptions = {}) {
    const { suppressRedirect = false, fromMarketplace = false } = options;
    const { user, loading: authLoading } = useAuth();
    const router = useRouter();
    const [project, setProject] = useState<Project | null>(null);
    const [loading, setLoading] = useState(true);
    const [isSaving, setIsSaving] = useState(false);
    const [error, setError] = useState<string | null>(null);
    
    // Use a ref to always have the latest project state for callbacks
    const projectRef = useRef<Project | null>(null);
    useEffect(() => {
        projectRef.current = project;
    }, [project]);

    const isGuest = projectId.startsWith('guest-');

    // next-auth hands out a new user object every time the tab regains focus. Reloading on
    // that would unmount the editors and throw away edits that are not saved yet.
    const userId = user?.uid;

    const loadProject = useCallback(async () => {
        if (authLoading && !fromMarketplace) return; // Marketplace doesn't require auth to read

        setLoading(true);
        setError(null);
        try {
            if (fromMarketplace) {
                const result = await getMarketplaceProjectAction(projectId);
                if (result.success && result.data) {
                    setProject(result.data);
                } else {
                    if (!suppressRedirect) router.push('/marketplace');
                    setError(result.error || 'Project not found');
                }
            } else if (isGuest) {
                const guestProject = LocalProjectStore.getProject(projectId);
                if (guestProject) {
                    setProject(guestProject);
                } else {
                    if (!suppressRedirect) router.push('/editor');
                    setError('Project not found');
                }
            } else if (userId) {
                const result = await getProjectAction(projectId);
                if (result.success && result.data) {
                    setProject(result.data);
                } else {
                    if (!suppressRedirect) router.push('/editor');
                    setError(result.error || 'Project not found');
                }
            } else {
                if (!suppressRedirect) router.push('/login');
                setError('Unauthorized');
            }
        } catch (error) {
            console.error('Error loading project:', error);
            if (!suppressRedirect) router.push('/editor');
            setError('Failed to load project');
        } finally {
            setLoading(false);
        }
    }, [userId, authLoading, projectId, router, isGuest, suppressRedirect, fromMarketplace]);

    useEffect(() => {
        loadProject();
    }, [loadProject]);

    const serializeForServer = useCallback((p: Project): any => {
        const serialized = { ...p };
        if (serialized.createdAt instanceof Date) serialized.createdAt = serialized.createdAt.toISOString() as any;
        if (serialized.updatedAt instanceof Date) serialized.updatedAt = serialized.updatedAt.toISOString() as any;
        
        if (serialized.customPieces) {
            serialized.customPieces = serialized.customPieces.map(pc => ({
                ...pc,
                createdAt: pc.createdAt instanceof Date ? pc.createdAt.toISOString() : pc.createdAt,
                updatedAt: pc.updatedAt instanceof Date ? pc.updatedAt.toISOString() : pc.updatedAt,
            })) as any;
        }
        
        if (serialized.squareLogic) {
            const newSquareLogic: any = {};
            for (const [key, val] of Object.entries(serialized.squareLogic)) {
                newSquareLogic[key] = {
                    ...val,
                    createdAt: val.createdAt instanceof Date ? val.createdAt.toISOString() : (val.createdAt as any),
                    updatedAt: val.updatedAt instanceof Date ? val.updatedAt.toISOString() : (val.updatedAt as any)
                };
            }
            serialized.squareLogic = newSquareLogic;
        }
        return serialized;
    }, []);

    // Saves run one after another. A save that is asked for while another one is still in
    // flight waits for it instead of being dropped (it used to return false right away, so
    // an edit made during a slow save was silently never stored).
    const saveChainRef = useRef<Promise<unknown>>(Promise.resolve());
    const pendingSavesRef = useRef(0);

    /**
     * Saves `updates` on top of the latest known project and resolves with whether it worked.
     * Pass a function to build the updates from the project as it is when the save actually
     * runs; that way a queued save does not overwrite what the saves before it changed.
     */
    const saveProject = useCallback((updates: Partial<Project> | ((current: Project) => Partial<Project>)): Promise<boolean> => {
        const run = async (): Promise<boolean> => {
            const current = projectRef.current;
            if (!current) return false;

            try {
                const resolved = typeof updates === 'function' ? updates(current) : updates;
                const updatedProject: Project = {
                    ...current,
                    ...resolved,
                    updatedAt: new Date()
                };

                if (isGuest) {
                    LocalProjectStore.saveProject(updatedProject);
                } else if (user) {
                    const result = await saveProjectAction(serializeForServer(updatedProject));
                    if (!result.success) {
                        toast.error(result.error || 'Failed to save project');
                        return false;
                    }
                } else {
                    return false;
                }

                // Keep the ref in step right away so the next queued save builds on this one.
                projectRef.current = updatedProject;
                setProject(updatedProject);
                return true;
            } catch (error) {
                console.error('Error saving project:', error);
                toast.error(error instanceof Error ? error.message : 'Failed to save project');
                return false;
            }
        };

        pendingSavesRef.current++;
        setIsSaving(true);
        const result = saveChainRef.current.then(run, run);
        saveChainRef.current = result;
        return result.finally(() => {
            pendingSavesRef.current--;
            if (pendingSavesRef.current === 0) setIsSaving(false);
        });
    }, [user, isGuest, serializeForServer]);

    const saveBoard = useCallback(async (boardData: any) => {
        if (!projectRef.current) return false;

        try {
            const updatedProject: Project = {
                ...projectRef.current,
                ...boardData,
                updatedAt: new Date()
            };

            // Update local state immediately for responsiveness
            setProject(updatedProject);

            if (isGuest) {
                LocalProjectStore.saveProject(updatedProject);
                return true;
            } else if (user) {
                // For board data, we use a specific optimized action
                const result = await saveProjectBoardAction(projectId, boardData);
                if (!result.success) toast.error(result.error || 'Failed to save board');
                return result.success;
            }
            return false;
        } catch (error) {
            console.error('Error saving board info:', error);
            toast.error(error instanceof Error ? error.message : 'Failed to save board');
            return false;
        }
    }, [user, isGuest, projectId]);

    return {
        project,
        loading: authLoading || loading,
        isSaving,
        error,
        saveProject,
        saveBoard,
        refresh: loadProject,
        isGuest,
        user
    };
}
