"use client"

import { useState } from "react"
import { Eye, EyeOff, Loader2 } from "lucide-react"
import { useTranslations } from "next-intl"
import { useRouter } from "next/navigation"
import { signIn } from "next-auth/react"
import { signUpAction } from "@/app/actions/auth"
import { Link } from "@/i18n/navigation"

interface SignUpFormProps {
    onSwitchToLogin: () => void
}

export default function SignUpForm({ onSwitchToLogin }: SignUpFormProps) {
    const t = useTranslations("Auth")
    const router = useRouter()

    const [email, setEmail] = useState("")
    const [password, setPassword] = useState("")
    const [confirmPassword, setConfirmPassword] = useState("")
    const [displayName, setDisplayName] = useState("")
    const [showPassword, setShowPassword] = useState(false)
    const [confirmedAgePrivacy, setConfirmedAgePrivacy] = useState(false)
    const [loading, setLoading] = useState(false)
    const [error, setError] = useState<string | null>(null)

    const handleSubmit = async (e: React.FormEvent) => {
        e.preventDefault()
        setError(null)

        // Validation
        if (password !== confirmPassword) {
            setError(t("passwordsDoNotMatch"))
            return
        }
        if (password.length < 6) {
            setError(t("passwordTooShort"))
            return
        }
        if (!confirmedAgePrivacy) {
            setError(t("agePrivacyRequired"))
            return
        }

        setLoading(true)

        try {
            const result = await signUpAction(email, password, displayName)
            if (!result.success) {
                if (result.error === "Email already in use") {
                    setError(t("emailAlreadyInUse"))
                } else {
                    setError(result.error || t("signUpError"))
                }
                return
            }

            // Sync with NextAuth session
            const signInResult = await signIn("credentials", {
                email,
                password,
                redirect: false
            });

            if (signInResult?.error) {
                console.error("NextAuth signin error:", signInResult.error)
                setError(t("signUpError"))
                return
            }

            // Redirect to home
            router.push("/")

        } catch (err: any) {
            console.error(err)
            setError(err.message || t("signUpError"))
        } finally {
            setLoading(false)
        }
    }

    return (
        <form onSubmit={handleSubmit} className="w-full space-y-4 animate-in fade-in slide-in-from-right-8 duration-500">
            <h2 className="text-2xl font-bold text-white mb-6 text-center">{t("createAccount")}</h2>

            {/* Display Name */}
            <div className="space-y-1">
                <label className="text-white/60 text-sm ml-1">{t("displayName")}</label>
                <input
                    type="text"
                    value={displayName}
                    onChange={(e) => setDisplayName(e.target.value)}
                    className="w-full bg-white/10 border border-white/20 rounded-xl px-4 py-3 text-white placeholder-white/30 focus:outline-hidden focus:ring-2 focus:ring-amber-500/50 transition-all"
                    placeholder={t("displayNamePlaceholder")}
                />
            </div>

            {/* Email */}
            <div className="space-y-1">
                <label className="text-white/60 text-sm ml-1">{t("email")}</label>
                <input
                    type="email"
                    required
                    value={email}
                    onChange={(e) => {
                        setEmail(e.target.value)
                        setError(null)
                    }}
                    className="w-full bg-white/10 border border-white/20 rounded-xl px-4 py-3 text-white placeholder-white/30 focus:outline-hidden focus:ring-2 focus:ring-amber-500/50 transition-all"
                    placeholder="name@example.com"
                />
            </div>

            {/* Password */}
            <div className="space-y-1 relative">
                <label className="text-white/60 text-sm ml-1">{t("password")}</label>
                <div className="relative">
                    <input
                        type={showPassword ? "text" : "password"}
                        required
                        value={password}
                        onChange={(e) => {
                            setPassword(e.target.value)
                            setError(null)
                        }}
                        className="w-full bg-white/10 border border-white/20 rounded-xl px-4 py-3 text-white placeholder-white/30 focus:outline-hidden focus:ring-2 focus:ring-amber-500/50 transition-all pr-10"
                        placeholder="••••••••"
                    />
                    <button
                        type="button"
                        onClick={() => setShowPassword(!showPassword)}
                        className="absolute right-3 top-1/2 -translate-y-1/2 text-white/50 hover:text-white transition-colors"
                    >
                        {showPassword ? <EyeOff size={18} /> : <Eye size={18} />}
                    </button>
                </div>
            </div>

            {/* Confirm Password */}
            <div className="space-y-1 relative">
                <label className="text-white/60 text-sm ml-1">{t("confirmPassword")}</label>
                <input
                    type={showPassword ? "text" : "password"}
                    required
                    value={confirmPassword}
                    onChange={(e) => {
                        setConfirmPassword(e.target.value)
                        setError(null)
                    }}
                    className="w-full bg-white/10 border border-white/20 rounded-xl px-4 py-3 text-white placeholder-white/30 focus:outline-hidden focus:ring-2 focus:ring-amber-500/50 transition-all"
                    placeholder="••••••••"
                />
            </div>

            {/* Age (16+) and privacy policy confirmation */}
            <label className="flex items-start gap-3 text-sm text-white/60 cursor-pointer select-none">
                <input
                    type="checkbox"
                    required
                    checked={confirmedAgePrivacy}
                    onChange={(e) => {
                        setConfirmedAgePrivacy(e.target.checked)
                        setError(null)
                    }}
                    className="mt-0.5 h-4 w-4 shrink-0 accent-amber-500"
                />
                <span>
                    {t.rich("agePrivacyConfirm", {
                        link: (chunks) => (
                            <Link href="/privacy-policy" target="_blank" className="text-amber-400 hover:text-amber-300 underline">
                                {chunks}
                            </Link>
                        ),
                    })}
                </span>
            </label>

            {error && (
                <div className="p-3 bg-red-500/10 border border-red-500/20 text-red-400 rounded-lg text-sm font-medium text-center animate-shake">
                    {error}
                </div>
            )}

            <button
                type="submit"
                disabled={loading}
                className="w-full bg-amber-500 hover:bg-amber-400 text-black font-bold py-3.5 rounded-xl transition-all duration-300 transform active:scale-[0.98] shadow-lg shadow-amber-500/20 flex items-center justify-center gap-2 mt-4"
            >
                {loading ? <Loader2 className="animate-spin" /> : t("signUp")}
            </button>

            <div className="text-center mt-6">
                <p className="text-white/50 text-sm">
                    {t("alreadyHaveAccount")}{" "}
                    <button
                        type="button"
                        onClick={onSwitchToLogin}
                        className="text-amber-400 hover:text-amber-300 font-semibold hover:underline transition-all"
                    >
                        {t("signIn")}
                    </button>
                </p>
            </div>
        </form>
    )
}
