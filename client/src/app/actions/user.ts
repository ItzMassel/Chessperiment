"use server";
import 'server-only';

import { auth } from "@/auth";
import { deleteUserAccount, updateUserName } from "@/db";
import { revalidatePath } from "next/cache";
import { cleanDisplayName, PROJECT_LIMITS } from "@/lib/project-validation";

export async function deleteUserAccountAction() {
    const session = await auth();
    if (!session?.user?.id) throw new Error("Unauthorized");

    await deleteUserAccount(session.user.id);
    // Note: Sign out should be handled on the client side after this action succeeds
}

export async function updateUserNameAction(newName: string) {
    const session = await auth();
    if (!session?.user?.id) throw new Error("Unauthorized");

    const name = cleanDisplayName(newName);
    if (!name) {
        throw new Error(`Name must be 1-${PROJECT_LIMITS.displayName} characters`);
    }

    await updateUserName(session.user.id, name);
    revalidatePath("/profile");
}
