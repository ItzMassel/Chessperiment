import { NextRequest, NextResponse } from "next/server"
import { auth } from "@/auth"
import { saveGameResult } from "@/db"
import { rateLimit } from "@/lib/rate-limit"

const MAX_ROOM_ID_LENGTH = 100
const MAX_AGE_MS = 24 * 60 * 60 * 1000
const MAX_FUTURE_SKEW_MS = 5 * 60 * 1000

export async function POST(request: NextRequest) {
    try {
        const session = await auth()

        if (!session?.user?.id) {
            return NextResponse.json(
                { error: "Unauthorized" },
                { status: 401 }
            )
        }

        // At most 30 results per user per minute.
        if (!rateLimit(`game-result:${session.user.id}`, 30, 60 * 1000)) {
            return NextResponse.json(
                { error: "Too many requests" },
                { status: 429 }
            )
        }

        let body: unknown
        try {
            body = await request.json()
        } catch {
            return NextResponse.json({ error: "Invalid JSON" }, { status: 400 })
        }
        if (!body || typeof body !== "object") {
            return NextResponse.json({ error: "Invalid body" }, { status: 400 })
        }
        const { result, roomId, timestamp } = body as Record<string, unknown>

        if (typeof result !== "string" || !["win", "loss", "draw"].includes(result)) {
            return NextResponse.json(
                { error: "Invalid result" },
                { status: 400 }
            )
        }

        if (roomId !== undefined && roomId !== null && (typeof roomId !== "string" || roomId.length > MAX_ROOM_ID_LENGTH)) {
            return NextResponse.json({ error: "Invalid roomId" }, { status: 400 })
        }

        // The timestamp is optional (defaults to now), but if sent it must be a real date
        // that is not in the future and not older than a day.
        let when = new Date()
        if (timestamp !== undefined && timestamp !== null) {
            if (typeof timestamp !== "string" && typeof timestamp !== "number") {
                return NextResponse.json({ error: "Invalid timestamp" }, { status: 400 })
            }
            when = new Date(timestamp)
            const age = Date.now() - when.getTime()
            if (Number.isNaN(when.getTime()) || age < -MAX_FUTURE_SKEW_MS || age > MAX_AGE_MS) {
                return NextResponse.json({ error: "Invalid timestamp" }, { status: 400 })
            }
        }

        await saveGameResult({
            userId: session.user.id,
            result: result as "win" | "loss" | "draw",
            timestamp: when,
            roomId: typeof roomId === "string" ? roomId : undefined,
        })

        return NextResponse.json({ success: true })
    } catch (error) {
        console.error("Error saving game result:", error)
        return NextResponse.json(
            { error: "Internal server error" },
            { status: 500 }
        )
    }
}
