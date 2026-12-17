import { NextRequest, NextResponse } from "next/server"
import { auth } from "@/auth"
import { getUserGameHistory } from "@/db"

export async function GET(request: NextRequest) {
    try {
        const session = await auth()

        if (!session?.user?.id) {
            return NextResponse.json(
                { error: "Unauthorized" },
                { status: 401 }
            )
        }

        const { searchParams } = new URL(request.url)
        // Integer between 1 and 100; anything else (text, negative, huge) falls back to / is clamped to that range.
        const parsed = Number.parseInt(searchParams.get("limit") ?? "", 10)
        const limit = Number.isNaN(parsed) ? 10 : Math.min(Math.max(parsed, 1), 100)

        const history = await getUserGameHistory(session.user.id, limit)

        return NextResponse.json(history)
    } catch (error) {
        console.error("Error fetching game history:", error)
        return NextResponse.json(
            { error: "Internal server error" },
            { status: 500 }
        )
    }
}
