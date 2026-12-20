'use server';

import 'server-only';
import bcrypt from 'bcryptjs';
import { headers } from 'next/headers';
import { isValidEmail, rateLimit, validatePassword } from '@/lib/rate-limit';
import { getTrustedClientIp } from '@/lib/ai/clientKey';
import { getUserByEmail, createUserWithPassword, setUserPasswordHash, createPasswordResetToken, consumePasswordResetToken, getUserById } from '@/db/users';

type ActionResult = { success: true } | { success: false; error: string };

const RATE_WINDOW_MS = 60 * 60 * 1000;
const MAX_NAME_LENGTH = 100;

async function getClientIp(): Promise<string> {
    try {
        const h = await headers();
        return getTrustedClientIp((name) => h.get(name));
    } catch {
        return 'unknown';
    }
}

export async function signUpAction(email: string, password: string, displayName?: string): Promise<ActionResult> {
    const normalizedEmail = typeof email === 'string' ? email.trim().toLowerCase() : '';
    if (!normalizedEmail || !password || typeof password !== 'string') {
        return { success: false, error: 'Email and password are required' };
    }
    if (!isValidEmail(normalizedEmail)) {
        return { success: false, error: 'Please enter a valid email address' };
    }
    const passwordError = validatePassword(password);
    if (passwordError) {
        return { success: false, error: passwordError };
    }
    const ip = await getClientIp();
    if (!rateLimit(`signup:ip:${ip}`, 10, RATE_WINDOW_MS) || !rateLimit(`signup:email:${normalizedEmail}`, 5, RATE_WINDOW_MS)) {
        return { success: false, error: 'Too many attempts. Please try again later.' };
    }

    try {
        const existing = await getUserByEmail(normalizedEmail);
        if (existing) {
            return { success: false, error: 'Email already in use' };
        }
        const passwordHash = await bcrypt.hash(password, 10);
        await createUserWithPassword(normalizedEmail, passwordHash, displayName?.trim().slice(0, MAX_NAME_LENGTH) || null);
        return { success: true };
    } catch (error) {
        console.error('signUpAction error:', error);
        return { success: false, error: 'Failed to create account' };
    }
}

export async function requestPasswordResetAction(email: string): Promise<ActionResult> {
    const normalizedEmail = typeof email === 'string' ? email.trim().toLowerCase() : '';
    // Same response as for unknown accounts so none of these checks reveal anything.
    if (!isValidEmail(normalizedEmail)) return { success: true };
    const ip = await getClientIp();
    if (!rateLimit(`reset:ip:${ip}`, 10, RATE_WINDOW_MS) || !rateLimit(`reset:email:${normalizedEmail}`, 3, RATE_WINDOW_MS)) {
        return { success: true };
    }
    try {
        const user = await getUserByEmail(normalizedEmail);
        // Always return success regardless of whether the account exists, so this
        // can't be used to enumerate registered emails.
        if (!user) return { success: true };

        const token = await createPasswordResetToken(user.id);
        const origin = process.env.AUTH_URL || process.env.NEXTAUTH_URL || 'http://localhost:3000';
        const resetUrl = `${origin}/reset-password?token=${token}`;

        const { Resend } = await import('resend');
        const resend = new Resend(process.env.RESEND_API_KEY);
        const { error: sendError } = await resend.emails.send({
            from: 'Chessperiment <onboarding@resend.dev>',
            to: [normalizedEmail],
            subject: 'Reset your Chessperiment password',
            html: `
                <div style="font-family: sans-serif; padding: 20px; color: #333; line-height: 1.6;">
                    <h2>Reset your password</h2>
                    <p>Click the link below to choose a new password. This link expires in 1 hour.</p>
                    <p><a href="${resetUrl}" style="color: #d97706; font-weight: 600;">Reset password</a></p>
                    <p style="font-size: 0.8em; color: #666;">If you didn't request this, you can ignore this email.</p>
                </div>
            `,
        });
        if (sendError) {
            // The response stays generic (no enumeration), but a failed mail must not look like a success in the logs.
            console.error('requestPasswordResetAction: reset email was NOT sent:', sendError);
        }
        return { success: true };
    } catch (error) {
        console.error('requestPasswordResetAction error:', error);
        // Still don't leak whether the account exists.
        return { success: true };
    }
}

export async function resetPasswordAction(token: string, newPassword: string): Promise<ActionResult> {
    const passwordError = typeof newPassword === 'string' ? validatePassword(newPassword) : 'Password is required';
    if (passwordError) {
        return { success: false, error: passwordError };
    }
    if (typeof token !== 'string' || !token || token.length > 200) {
        return { success: false, error: 'This reset link is invalid or has expired' };
    }
    const ip = await getClientIp();
    if (!rateLimit(`resetconfirm:ip:${ip}`, 20, RATE_WINDOW_MS)) {
        return { success: false, error: 'Too many attempts. Please try again later.' };
    }
    try {
        const userId = await consumePasswordResetToken(token);
        if (!userId) {
            return { success: false, error: 'This reset link is invalid or has expired' };
        }
        const user = await getUserById(userId);
        if (!user) {
            return { success: false, error: 'Account no longer exists' };
        }
        const passwordHash = await bcrypt.hash(newPassword, 10);
        await setUserPasswordHash(userId, passwordHash);
        return { success: true };
    } catch (error) {
        console.error('resetPasswordAction error:', error);
        return { success: false, error: 'Failed to reset password' };
    }
}
