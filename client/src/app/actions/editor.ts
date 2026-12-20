"use server";
import 'server-only';

import { auth } from "@/auth";
import { 
    migrateUserData, 
    hasUserMigrated, 
    getUserProjects, 
    deleteProject, 
    toggleProjectStar,
    getProject,
    saveProject,
    saveProjectBoard 
} from "@/db";
import { revalidatePath } from "next/cache";
import { Project } from "@/types/Project";
import { validateBoardFields, validateProjectInput } from "@/lib/project-validation";

// Outside production (local dev / test builds), append the real error message so a
// misconfigured environment (missing SUPABASE_DB_URL, a read-only DB connection, etc.) is
// visible in the UI instead of silently failing behind a generic message. Keyed on NODE_ENV
// (not a Vercel-only variable) so self-hosted production (pm2) never leaks DB errors to users.
function describeServerError(error: unknown, fallback: string): string {
    if (process.env.NODE_ENV === "production") return fallback;
    const detail = error instanceof Error ? error.message : String(error);
    return `${fallback}: ${detail}`;
}

/**
 * Server action to trigger lazy data migration for the authenticated user.
 */
export async function migrateUserAction() {
    const session = await auth();
    const userId = session?.user?.id;

    if (!userId) {
        throw new Error("Unauthorized: No user session found during migration");
    }

    try {
        console.log(`Checking migration doc for user: ${userId}`);
        const alreadyMigrated = await hasUserMigrated(userId);
        console.log(`Already migrated: ${alreadyMigrated}`);
        
        if (!alreadyMigrated) {
            console.log(`Starting migration for user: ${userId}`);
            await migrateUserData(userId);
            console.log(`Migration completed for user: ${userId}`);
            revalidatePath("/editor");
        }
        return { success: true };
    } catch (error) {
        console.error("Migration error:", error);
        return { success: false, error: "Failed to migrate user data" };
    }
}

/**
 * Server action to fetch all projects for the authenticated user.
 */
export async function getUserProjectsAction() {
    const session = await auth();
    const userId = session?.user?.id;
    if (!userId) return { success: false, error: "Unauthorized" };

    try {
        const projects = await getUserProjects(userId);
        return { success: true, data: projects };
    } catch (error) {
        console.error("Error fetching projects:", error);
        return { success: false, error: "Failed to fetch projects" };
    }
}

/**
 * Server action to delete a project.
 */
export async function deleteProjectAction(projectId: string) {
    const session = await auth();
    const userId = session?.user?.id;
    if (!userId) return { success: false, error: "Unauthorized" };

    try {
        await deleteProject(projectId, userId);
        revalidatePath("/editor");
        return { success: true };
    } catch (error) {
        console.error("Error deleting project:", error);
        return { success: false, error: "Failed to delete project" };
    }
}

/**
 * Server action to toggle project star status.
 */
export async function toggleProjectStarAction(projectId: string) {
    const session = await auth();
    const userId = session?.user?.id;
    if (!userId) return { success: false, error: "Unauthorized" };

    try {
        const newState = await toggleProjectStar(projectId, userId);
        revalidatePath("/editor");
        return { success: true, isStarred: newState };
    } catch (error) {
        console.error("Error toggling project star:", error);
        return { success: false, error: "Failed to update project" };
    }
}

/**
 * Server action to fetch a single project.
 */
export async function getProjectAction(projectId: string) {
    const session = await auth();
    const userId = session?.user?.id;
    if (!userId) return { success: false, error: "Unauthorized" };

    try {
        const project = await getProject(projectId, userId);
        if (!project) return { success: false, error: "Project not found" };
        return { success: true, data: project };
    } catch (error) {
        console.error("Error fetching project:", error);
        return { success: false, error: "Failed to fetch project" };
    }
}

/**
 * Server action to save or update a project.
 */
export async function saveProjectAction(project: Project) {
    const session = await auth();
    const userId = session?.user?.id;
    if (!userId) return { success: false, error: "Unauthorized" };

    const invalid = validateProjectInput(project);
    if (invalid) return { success: false, error: invalid };

    try {
        // Ensure userId matches session
        const projectToSave = { ...project, userId };
        const projectId = await saveProject(projectToSave);
        revalidatePath(`/editor/${projectId}`);
        revalidatePath("/editor");
        return { success: true, projectId };
    } catch (error) {
        console.error("Error saving project:", error);
        return { success: false, error: describeServerError(error, "Failed to save project") };
    }
}

/**
 * Server action to save only the board-related data of a project.
 * This is optimized for the auto-save in the board editor.
 */
export async function saveProjectBoardAction(projectId: string, boardData: {
    rows: number,
    cols: number,
    gridType?: 'square' | 'hex',
    activeSquares: string[],
    placedPieces: Record<string, { type: string; color: string; movement?: 'run' | 'jump' }>
}) {
    const session = await auth();
    const userId = session?.user?.id;
    if (!userId) return { success: false, error: "Unauthorized" };

    const invalid = boardData?.rows === undefined || boardData?.cols === undefined || !boardData.activeSquares || !boardData.placedPieces
        ? 'Invalid board data'
        : validateBoardFields(boardData);
    if (invalid) return { success: false, error: invalid };

    try {
        await saveProjectBoard(projectId, userId, boardData);
        revalidatePath(`/editor/${projectId}`);
        // We don't necessarily need to revalidate /editor for board-only changes
        // unless they affect the preview, but let's keep it for now.
        return { success: true };
    } catch (error) {
        console.error("Error saving board data:", error);
        return { success: false, error: describeServerError(error, "Failed to save board") };
    }
}
