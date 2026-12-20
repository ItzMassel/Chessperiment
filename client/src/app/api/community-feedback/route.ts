import { NextRequest, NextResponse } from "next/server";
import { rateLimit, isValidEmail } from "@/lib/rate-limit";
import { getTrustedClientIp } from "@/lib/ai/clientKey";

export async function POST(req: NextRequest) {
    // Trusted client address only (see lib/ai/clientKey.ts): x-forwarded-for's first entry is client-controlled.
    const ip = getTrustedClientIp((name) => req.headers.get(name));
    if (!rateLimit(`feedback:ip:${ip}`, 5, 60 * 60 * 1000)) {
        return NextResponse.json({ error: "Too many requests" }, { status: 429 });
    }

    let body: { type?: unknown; message?: unknown; email?: unknown };
    try {
        body = await req.json();
    } catch {
        return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
    }
    if (!body || typeof body !== "object" || Array.isArray(body)) {
        return NextResponse.json({ error: "Invalid body" }, { status: 400 });
    }

    const { type, message } = body;
    const email = body.email ?? "";

    if (typeof type !== "string" || !["bug", "feature", "general"].includes(type)) {
        return NextResponse.json({ error: "Invalid type" }, { status: 400 });
    }
    if (!message || typeof message !== "string" || message.trim().length < 5) {
        return NextResponse.json({ error: "Message too short" }, { status: 400 });
    }
    if (message.length > 2000) {
        return NextResponse.json({ error: "Message too long" }, { status: 400 });
    }
    if (typeof email !== "string" || (email && !isValidEmail(email.trim()))) {
        return NextResponse.json({ error: "Invalid email" }, { status: 400 });
    }

    try {
        const { db } = await import('@/db');
        const { communityFeedback } = await import('@/db/schema');
        await db.insert(communityFeedback).values({
            type,
            message: message.trim(),
            email: email.trim(),
            status: 'new',
            createdAt: new Date(),
        });

        return NextResponse.json({ success: true });
    } catch (error) {
        console.error("Error saving community feedback:", error);
        return NextResponse.json({ error: "Server error" }, { status: 500 });
    }
}
