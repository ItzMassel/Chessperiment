"use server";

import { Resend } from 'resend';
import { db } from '@/db';
import { referralResponses } from '@/db/schema';

// Must match the options in components/ReferralSurvey.tsx
const REFERRAL_SOURCES = [
    "Reddit",
    "Discord",
    "Other chess forums (Chess.com, Lichess etc.)",
    "AI (ChatGPT, Gemini etc.)",
    "Recommendation",
    "Other",
] as const;

const OTHER_PREFIX = "Other: ";
const MAX_DETAIL = 500;

const escapeHtml = (s: string) =>
    s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

export async function submitReferralAction(answer: string) {
    if (!answer || typeof answer !== 'string') return { success: false, error: "No answer provided" };

    // The client sends either an option label or "Other: <free text>".
    let source: string = answer;
    let detail: string | null = null;
    if (answer.startsWith(OTHER_PREFIX)) {
        source = "Other";
        detail = answer.slice(OTHER_PREFIX.length).trim().slice(0, MAX_DETAIL) || null;
    }
    if (!(REFERRAL_SOURCES as readonly string[]).includes(source)) {
        return { success: false, error: "Invalid answer" };
    }

    try {
        await db.insert(referralResponses).values({ source, detail });
    } catch (err) {
        console.error("Survey Action Error (db):", err);
        return { success: false, error: "Internal server error" };
    }

    // Email notification is best effort: the answer is already saved.
    try {
        const resend = new Resend(process.env.RESEND_API_KEY);
        const { error } = await resend.emails.send({
            from: 'Referral Survey <onboarding@resend.dev>',
            to: ['lasse.secaccbs@gmail.com'],
            subject: 'New Referral Survey Response',
            html: `
                <div style="font-family: sans-serif; padding: 20px; color: #333; line-height: 1.6;">
                    <h2 style="color: #f59e0b;">New Referral Response</h2>
                    <p>A user just shared how they found <strong>Chessperiment</strong>:</p>
                    <div style="background: #f3f4f6; padding: 15px; border-radius: 8px; font-size: 1.1em; border-left: 4px solid #f59e0b;">
                        ${escapeHtml(detail ? `${source}: ${detail}` : source)}
                    </div>
                    <p style="margin-top: 20px; font-size: 0.8em; color: #666;">
                        Sent from the Chessperiment Referral Survey Component.
                    </p>
                </div>
            `,
        });
        if (error) console.error("Resend Error:", error);
    } catch (err) {
        console.error("Survey email failed:", err);
    }

    return { success: true };
}
