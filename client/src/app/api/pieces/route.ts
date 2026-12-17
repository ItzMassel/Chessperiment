import { NextResponse } from "next/server";
import { auth } from "@/auth";
import { db } from "@/db";
import { pixelPieces } from "@/db/schema";
import { eq } from "drizzle-orm";

const VALID_PIECE_TYPES = ['pawn', 'knight', 'bishop', 'rook', 'queen', 'king'];
const VALID_COLORS = ['white', 'black'];
const MAX_GRID_SIZE = 64;
const MAX_CELL_LENGTH = 32;
const MAX_BODY_BYTES = 200 * 1024;

// Same key for saving and loading: `${userId}_${pieceType}_${color}`.
function pieceKey(userId: string, pieceType: string, color: string) {
    return `${userId}_${pieceType}_${color}`;
}

function isValidPixels(pixels: unknown): pixels is string[][] {
    if (!Array.isArray(pixels) || pixels.length === 0 || pixels.length > MAX_GRID_SIZE) return false;
    return pixels.every(row =>
        Array.isArray(row) && row.length > 0 && row.length <= MAX_GRID_SIZE &&
        row.every(cell => typeof cell === 'string' && cell.length <= MAX_CELL_LENGTH)
    );
}

export async function GET(req: Request) {
    const { searchParams } = new URL(req.url);
    let piece = searchParams.get('piece');
    let color = searchParams.get('color');
    const session = await auth();
    if (!session?.user?.id) {
        return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    const userId = session.user.id;

    if (!piece) {
        return NextResponse.json({ error: "Missing piece" }, { status: 400 });
    }
    // Also accept the combined form `piece=pawn_white`.
    if (!color && piece.includes('_')) {
        [piece, color] = piece.split('_');
    }
    if (!VALID_PIECE_TYPES.includes(piece) || !color || !VALID_COLORS.includes(color)) {
        return NextResponse.json({ error: "Invalid piece or color" }, { status: 400 });
    }

    try {
        const rows = await db.select().from(pixelPieces).where(eq(pixelPieces.id, pieceKey(userId, piece, color))).limit(1);
        if (rows.length === 0) {
            return NextResponse.json({ error: "Piece not found" }, { status: 404 });
        }
        return NextResponse.json(rows[0]);
    } catch (error) {
        console.error("Error fetching piece:", error);
        return NextResponse.json({ error: "Internal Server Error" }, { status: 500 });
    }
}

export async function POST(req: Request) {
    const session = await auth();
    if (!session?.user?.id) {
        return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    const userId = session.user.id;

    const raw = await req.text();
    if (raw.length > MAX_BODY_BYTES) {
        return NextResponse.json({ error: "Payload too large" }, { status: 413 });
    }
    let data: { pieceType?: unknown; color?: unknown; pixels?: unknown };
    try {
        data = JSON.parse(raw);
    } catch {
        return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
    }
    if (!data || typeof data !== 'object') {
        return NextResponse.json({ error: "Invalid body" }, { status: 400 });
    }
    const { pieceType, color, pixels } = data;

    if (!pieceType || !color || !pixels) {
        return NextResponse.json({ error: "Missing data" }, { status: 400 });
    }

    if (typeof pieceType !== 'string' || !VALID_PIECE_TYPES.includes(pieceType)) {
        return NextResponse.json({ error: "Invalid piece type" }, { status: 400 });
    }

    if (typeof color !== 'string' || !VALID_COLORS.includes(color)) {
        return NextResponse.json({ error: "Invalid color" }, { status: 400 });
    }

    if (!isValidPixels(pixels)) {
        return NextResponse.json({ error: "Invalid pixel data (max 64x64 grid of color strings)" }, { status: 400 });
    }

    try {
        const id = pieceKey(userId, pieceType, color);
        await db.insert(pixelPieces).values({
            id,
            userId,
            pieceType,
            color,
            pixels,
        }).onConflictDoUpdate({
            target: pixelPieces.id,
            set: { pixels, updatedAt: new Date() },
        });

        return NextResponse.json({ success: true });
    } catch (error) {
        console.error("Error saving piece:", error);
        return NextResponse.json({ error: "Internal Server Error" }, { status: 500 });
    }
}
