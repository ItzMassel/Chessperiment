import NextAuth from "next-auth"
import { DrizzleAdapter } from "@auth/drizzle-adapter"
import bcrypt from "bcryptjs"
import { eq } from "drizzle-orm"
import { getDb } from "@/db"
import { users, accounts, sessions, verificationTokens } from "@/db/schema"
import { getUserByEmail, upsertMigratedUser } from "@/db/users"
import { verifyLegacyFirebasePassword } from "@/lib/firebase-legacy-auth"
import { authConfig } from "./auth.config"
import { isValidEmail, rateLimit } from "@/lib/rate-limit"
import { getTrustedClientIp } from "@/lib/ai/clientKey"

import Credentials from "next-auth/providers/credentials"

// @auth/drizzle-adapter does `instanceof`-style checks on the db instance, which
// the lazily-connecting proxy exported as `db` from "@/db" can't satisfy (its
// target is a plain `{}` until first query) — so it needs the real instance,
// built only when a connection string is actually configured (e.g. not during
// the dependency-free CI build check, which has no database available).
const LOGIN_WINDOW_MS = 15 * 60 * 1000;

const authDb = process.env.SUPABASE_DB_URL ? getDb() : undefined;

export const { handlers, auth, signIn, signOut } = NextAuth({
    adapter: authDb ? DrizzleAdapter(authDb, {
        usersTable: users,
        accountsTable: accounts,
        sessionsTable: sessions,
        verificationTokensTable: verificationTokens,
    }) : undefined,
    ...authConfig,
    callbacks: {
        ...authConfig.callbacks,
        async jwt(params) {
            const token = await authConfig.callbacks.jwt(params);
            // The name lives in the JWT from login time; refresh it from the DB so renames show up.
            // The same lookup enforces sessions: a JWT whose user no longer exists (deleted account) or
            // whose sessionVersion is older than the user's current one (password reset) is dropped.
            if (token.sub && process.env.SUPABASE_DB_URL) {
                try {
                    const [row] = await getDb().select({ name: users.name, sessionVersion: users.sessionVersion })
                        .from(users).where(eq(users.id, token.sub)).limit(1);
                    if (!row) return null;
                    // Tokens issued before sessionVersion existed carry no `sv`: treat as 0.
                    const tokenVersion = params.user ? row.sessionVersion : ((token.sv as number | undefined) ?? 0);
                    if (tokenVersion !== row.sessionVersion) return null;
                    token.sv = row.sessionVersion;
                    if (row.name) token.name = row.name;
                } catch (error) {
                    console.error("Could not refresh user name for session:", error);
                }
            }
            return token;
        },
    },
    providers: [
        ...(authConfig.providers || []),
        Credentials({
            name: "Credentials",
            credentials: {
                email: { label: "Email", type: "email" },
                password: { label: "Password", type: "password" },
            },
            async authorize(credentials, request) {
                const rawEmail = credentials?.email;
                const password = credentials?.password;
                if (typeof rawEmail !== "string" || typeof password !== "string" || !rawEmail || !password) return null;
                const email = rawEmail.trim().toLowerCase();
                // Guard against huge inputs reaching bcrypt / the DB.
                // (No min/max password rules here: older accounts may predate them.)
                if (!isValidEmail(email) || password.length > 1024) return null;

                // Brute-force protection (in-memory, per server instance): per email+IP and per IP.
                // Failures are indistinguishable (always `null` = generic "invalid credentials").
                const ip = getTrustedClientIp((name) => request?.headers?.get(name));
                if (
                    !rateLimit(`login:ip:${ip}:${email}`, 10, LOGIN_WINDOW_MS) ||
                    !rateLimit(`login:ip:${ip}`, 60, LOGIN_WINDOW_MS)
                ) {
                    return null;
                }

                try {
                    const user = await getUserByEmail(email);

                    if (user?.passwordHash) {
                        const valid = await bcrypt.compare(password, user.passwordHash);
                        if (!valid) return null;
                        return { id: user.id, name: user.name, email: user.email, image: user.image };
                    }

                    // Not yet migrated locally (or never signed up here) — fall back to
                    // verifying against Firebase once, then migrate them permanently.
                    const legacy = await verifyLegacyFirebasePassword(email, password);
                    if (!legacy) return null;

                    // An account row for this email already exists without a local password (e.g. a
                    // Google sign-in). Firebase never verified sign-up emails, so only merge the
                    // password into it if Firebase confirmed the address; otherwise anyone could have
                    // registered the victim's email there and take over the account here.
                    // (The owner can still use Google, or "forgot password", to get in.)
                    if (user && !legacy.emailVerified) return null;

                    const passwordHash = await bcrypt.hash(password, 10);
                    const migrated = await upsertMigratedUser(legacy.uid, legacy.email, passwordHash, user?.name ?? legacy.displayName);
                    return { id: migrated.id, name: migrated.name, email: migrated.email, image: migrated.image };
                } catch (error) {
                    console.error("Credentials authorize error:", error);
                    return null;
                }
            }
        })
    ],
    debug: process.env.NODE_ENV === "development",
})
