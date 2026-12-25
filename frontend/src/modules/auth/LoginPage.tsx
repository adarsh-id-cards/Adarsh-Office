import * as React from "react";
import { Navigate, useLocation, useNavigate } from "react-router-dom";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { AlertCircle, ArrowLeft, ArrowUpRight, Eye, EyeOff, Globe, Loader2, Lock, LogIn, User, UserCircle2 } from "lucide-react";
import adarshLogo from "@/assets/adarsh-logo.png";
import authCloudsBack from "@/assets/auth-clouds-back.webp";
import authCloudsFront from "@/assets/auth-clouds-front.webp";
import authPlane from "@/assets/auth-plane.webp";
import { useAuth } from "@/hooks/useAuth";
import { useUiShellStore } from "@/hooks/useToastStore";
import { ApiClientError } from "@/services/apiClient";
import { authService } from "@/services/authService";
import { envConfig } from "@/lib/env";

const loginSchema = z.object({
  username: z.string().trim().min(1, "Username or work email is required."),
  password: z.string().min(1, "Password is required."),
});

type LoginFormValues = z.infer<typeof loginSchema>;

const SOFT_INPUT_CLASS =
  "w-full py-2.5 pl-10 pr-3.5 rounded-xl bg-[#F1F5F9]/90 border border-slate-200/80 text-sm text-[#111827] placeholder:text-[#64748B] normal-case focus:outline-none focus:bg-white focus:border-[#94A3B8] transition-all";

const DARK_CTA_CLASS =
  "w-full py-2.5 rounded-xl bg-gradient-to-b from-[#292D36] to-[#111318] hover:from-[#1F232B] hover:to-[#090B0E] disabled:opacity-50 text-white text-sm font-medium normal-case shadow-[0_8px_20px_-6px_rgba(17,19,24,0.45)] flex items-center justify-center gap-2 transition-all cursor-pointer";

const SOFT_BACK_CLASS =
  "w-full py-2.5 rounded-xl bg-white/90 border border-slate-200 hover:bg-slate-50 text-xs font-medium text-slate-600 normal-case flex items-center justify-center gap-1.5 transition-colors cursor-pointer";

export function LoginPage(): React.ReactElement {
  const { isAuthenticated, login } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const addToast = useUiShellStore((state) => state.addToast);
  const [authError, setAuthError] = React.useState<string | null>(null);
  const [step, setStep] = React.useState<1 | 2>(1);
  const [isCheckingUser, setIsCheckingUser] = React.useState(false);
  const [showPassword, setShowPassword] = React.useState(false);
  const passwordInputRef = React.useRef<HTMLInputElement | null>(null);

  const rawFrom = (location.state as { from?: string } | null)?.from;
  const fromPath =
    rawFrom && rawFrom.startsWith("/") && !rawFrom.startsWith("//") && !rawFrom.startsWith("/login")
      ? rawFrom
      : "/orders";

  const {
    register,
    trigger,
    watch,
    setValue,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm<LoginFormValues>({
    resolver: zodResolver(loginSchema),
    defaultValues: {
      username: "",
      password: "",
    },
  });

  if (isAuthenticated) {
    return <Navigate to={fromPath} replace />;
  }

  const currentUsername = (watch("username") || "").trim();
  const passwordReg = register("password");

  const handleContinue = async (): Promise<void> => {
    if (isCheckingUser) return;
    setAuthError(null);
    const ok = await trigger("username");
    if (!ok) return;

    setIsCheckingUser(true);
    try {
      const check = await authService.checkIdentifier(currentUsername);
      if (!check.exists) {
        setAuthError(check.detail || "No account found with this username or work email.");
        return;
      }
      setStep(2);
      window.setTimeout(() => {
        passwordInputRef.current?.focus();
      }, 30);
    } catch (err) {
      if (err instanceof ApiClientError) {
        setAuthError(err.message);
      } else {
        setAuthError("Unable to verify username right now. Please try again.");
      }
    } finally {
      setIsCheckingUser(false);
    }
  };

  const onSubmit = async (values: LoginFormValues): Promise<void> => {
    setAuthError(null);
    try {
      const user = await login(values);
      addToast({
        title: `Welcome, ${user.full_name}`,
        description: `Signed in as ${user.role_label}.`,
        variant: "success",
      });
      navigate(fromPath, { replace: true });
    } catch (err) {
      if (err instanceof ApiClientError) {
        setAuthError(err.message);
      } else {
        setAuthError("Unable to sign in. Please verify your credentials and try again.");
      }
    }
  };

  return (
    <div
      className="relative flex min-h-screen items-center justify-center overflow-hidden px-4 pt-20 pb-12 text-[#111827] normal-case sm:px-6"
      style={{
        background: "linear-gradient(180deg, #9DD2F7 0%, #BEE2FB 36%, #DCF0FD 68%, #EEF8FF 100%)",
      }}
    >
      {/* Atmospheric Rainbow Backdrop + Flying Jet Above Edge-Free Clouds */}
      <div className="pointer-events-none fixed inset-0 overflow-hidden" aria-hidden="true">
        {/* Continuous Spectral Rainbow Arch Only (Zero Wireframe Rings) */}
        <svg
          className="absolute inset-0 h-full w-full"
          viewBox="0 0 1440 900"
          fill="none"
          preserveAspectRatio="xMidYMid slice"
        >
          <defs>
            <filter id="officeRainbowBlur" x="-25%" y="-25%" width="150%" height="150%">
              <feGaussianBlur stdDeviation="14" />
            </filter>
            <radialGradient
              id="officeRealRainbow"
              gradientUnits="userSpaceOnUse"
              cx="720"
              cy="625"
              r="595"
              fx="720"
              fy="625"
            >
              <stop offset="0%" stopColor="#FFFFFF" stopOpacity="0.16" />
              <stop offset="68%" stopColor="#FFFFFF" stopOpacity="0.10" />
              <stop offset="76%" stopColor="#C4B5FD" stopOpacity="0.22" />
              <stop offset="80.5%" stopColor="#93C5FD" stopOpacity="0.34" />
              <stop offset="84.5%" stopColor="#67E8F9" stopOpacity="0.36" />
              <stop offset="88.5%" stopColor="#86EFAC" stopOpacity="0.38" />
              <stop offset="92.5%" stopColor="#FDE047" stopOpacity="0.42" />
              <stop offset="96%" stopColor="#FDBA74" stopOpacity="0.35" />
              <stop offset="98.5%" stopColor="#FDA4AF" stopOpacity="0.26" />
              <stop offset="100%" stopColor="#FDA4AF" stopOpacity="0" />
            </radialGradient>
            <linearGradient id="officeRainbowMaskGrad" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="white" stopOpacity="0.92" />
              <stop offset="48%" stopColor="white" stopOpacity="0.76" />
              <stop offset="72%" stopColor="white" stopOpacity="0.16" />
              <stop offset="86%" stopColor="white" stopOpacity="0" />
            </linearGradient>
            <mask id="officeRainbowMask">
              <rect x="0" y="0" width="1440" height="900" fill="url(#officeRainbowMaskGrad)" />
            </mask>
          </defs>

          <g mask="url(#officeRainbowMask)">
            <circle
              cx="720"
              cy="625"
              r="595"
              fill="url(#officeRealRainbow)"
              filter="url(#officeRainbowBlur)"
              opacity="0.82"
            />
          </g>
        </svg>

        {/* Realistic Jetliner Flying Smoothly Above the Clouds with Active Thrusters & Contrail */}
        <div className="auth-plane-fly absolute bottom-[40vh] left-0 sm:bottom-[42vh]">
          <div className="-rotate-[3.5deg] relative flex items-center">
            {/* Trailing Atmospheric Contrail Vapor */}
            <div
              className="-mr-20 h-[3px] w-44 translate-y-[4px] rounded-full blur-[1px] sm:w-64"
              style={{
                background:
                  "linear-gradient(90deg, rgba(255,255,255,0) 0%, rgba(255,255,255,0.28) 45%, rgba(255,255,255,0.75) 88%, rgba(254,240,138,0.82) 100%)",
              }}
            />

            {/* Subtle Shimmering Thruster Glow Overlay + Realistic 3D Shaded Airliner */}
            <div className="relative shrink-0">
              <div
                className="auth-thruster-flame pointer-events-none absolute left-[26%] top-[62%] h-3 w-10 rounded-full blur-[3px]"
                style={{
                  background:
                    "radial-gradient(ellipse at right center, rgba(255,255,255,0.95) 0%, rgba(253,224,71,0.8) 45%, rgba(249,115,22,0) 100%)",
                }}
              />
              <img
                src={authPlane}
                alt=""
                draggable={false}
                className="h-auto w-[148px] select-none drop-shadow-[0_6px_12px_rgba(15,23,42,0.14)] sm:w-[176px]"
              />
            </div>
          </div>
        </div>

        {/* Edge-Free Repeating Realistic Cloud Sea (4:1 ratio -> 1 tile = 224vh) */}
        <div className="auth-cloud-mask-soft absolute inset-x-0 bottom-0 h-[56vh] overflow-hidden opacity-90">
          <div
            className="auth-cloud-track-slow h-full"
            style={{
              width: "896vh",
              backgroundImage: `url(${authCloudsBack})`,
              backgroundRepeat: "repeat-x",
              backgroundSize: "auto 100%",
              backgroundPosition: "0 bottom",
            }}
          />
        </div>

        {/* Edge-Free Repeating Illuminated Front Clouds (4.8:1 ratio -> 1 tile = 192vh) */}
        <div className="auth-cloud-mask-soft auth-cloud-float absolute inset-x-0 bottom-0 h-[40vh] overflow-hidden opacity-85">
          <div
            className="auth-cloud-track-mid h-full"
            style={{
              width: "768vh",
              backgroundImage: `url(${authCloudsFront})`,
              backgroundRepeat: "repeat-x",
              backgroundSize: "auto 100%",
              backgroundPosition: "0 bottom",
            }}
          />
        </div>

        {/* Subtle Luminous Horizon Mist */}
        <div className="absolute inset-x-0 bottom-0 h-[14vh] bg-gradient-to-t from-white/75 via-white/30 to-transparent" />
      </div>

      {/* Top Auth Navbar: Clean Logo + Name (Left) & Explore Adarsh ID Cards CTA (Right) */}
      <header className="fixed inset-x-0 top-0 z-20 flex items-center justify-between gap-4 px-5 py-4 sm:px-8">
        <div className="flex min-w-0 select-none items-center gap-2.5">
          <img src={adarshLogo} alt="Adarsh ID Cards logo" className="h-7 w-7 shrink-0 object-contain" />
          <div className="flex min-w-0 items-center">
            <span className="truncate text-sm font-bold tracking-tight text-[#111827]">Adarsh Pro Office</span>
          </div>
        </div>

        <a
          href="https://adarshbhopal.in"
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-[4px] border border-white/95 bg-white/85 px-3 text-xs font-semibold text-[#111827] shadow-[0_2px_8px_rgba(15,23,42,0.06)] transition-colors hover:bg-white"
        >
          <Globe className="h-3.5 w-3.5 text-[#E31E24]" aria-hidden="true" />
          <span>Explore Website</span>
          <ArrowUpRight className="h-3.5 w-3.5 text-slate-500" aria-hidden="true" />
        </a>
      </header>

      {/* Centered Frosted Sky-to-White Card */}
      <div className="relative z-10 mx-auto w-full max-w-[405px]">
        <div
          className="rounded-[4px] border border-white/95 px-6 py-7 backdrop-blur-md shadow-[0_24px_60px_-15px_rgba(15,23,42,0.12)] sm:px-8 sm:py-8"
          style={{
            background:
              "linear-gradient(180deg, rgba(226, 243, 255, 0.88) 0%, rgba(255, 255, 255, 0.96) 42%, #FFFFFF 100%)",
          }}
        >
          {/* Floating White Icon Tile */}
          <div className="relative mx-auto mb-5 flex h-12 w-12 items-center justify-center rounded-2xl border border-white bg-white shadow-[0_8px_20px_-4px_rgba(15,23,42,0.10)]">
            {step === 2 ? (
              <Lock className="h-5 w-5 text-[#111827]" />
            ) : (
              <LogIn className="h-5 w-5 text-[#111827]" />
            )}
          </div>

          {/* Step Indicator Dots */}
          <div className="mb-4 flex justify-center gap-1.5" role="group" aria-label="Login progress">
            {[1, 2].map((idx) => {
              const isCurrent = step === idx;
              const isCompleted = step > idx;
              return (
                <div
                  key={idx}
                  className={`h-1.5 rounded-[2px] transition-all duration-300 ${
                    isCurrent
                      ? "w-5 bg-[#111827]"
                      : isCompleted
                      ? "w-1.5 bg-[#15803D]"
                      : "w-1.5 bg-slate-300/80"
                  }`}
                />
              );
            })}
          </div>

          <form onSubmit={handleSubmit(onSubmit)} className="space-y-4" noValidate>
            {authError ? (
              <div
                className="flex items-start gap-2 rounded-xl border border-red-200/80 bg-red-50/90 p-3 text-xs text-red-700"
                role="alert"
              >
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-[#E31E24]" />
                <span>{authError}</span>
              </div>
            ) : null}

            <div className={step === 1 ? "space-y-3.5" : "hidden"}>
              <div className="mb-4 text-center">
                <h1 className="text-xl font-bold tracking-tight text-[#111827]">
                  Internal Staff Sign In
                </h1>
                <p className="mt-1 text-[10.5px] leading-tight text-[#64748B]/90">
                  {envConfig.companyName} &bull; Enter username or email
                </p>
              </div>

              <div>
                <label className="sr-only" htmlFor="username">
                  Username or Work Email
                </label>
                <div className="relative">
                  <User className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[#94A3B8]" />
                  <input
                    id="username"
                    type="text"
                    autoComplete="username"
                    autoFocus={step === 1}
                    placeholder="Username or work email"
                    aria-invalid={Boolean(errors.username)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") {
                        e.preventDefault();
                        void handleContinue();
                      }
                    }}
                    className={SOFT_INPUT_CLASS}
                    {...register("username")}
                  />
                </div>
                {errors.username?.message ? (
                  <p className="mt-1.5 px-1 text-xs text-red-600">{errors.username.message}</p>
                ) : null}
              </div>

              <button
                type="button"
                disabled={isCheckingUser}
                onClick={() => void handleContinue()}
                className={DARK_CTA_CLASS}
              >
                {isCheckingUser ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" />
                    <span>Checking...</span>
                  </>
                ) : (
                  <span>Continue</span>
                )}
              </button>
            </div>

            {step === 2 ? (
              <div className="space-y-3.5">
                <div className="mb-4 text-center">
                  <h1 className="text-xl font-bold tracking-tight text-[#111827]">
                    Enter your password
                  </h1>
                  <p className="mt-1 text-[10.5px] leading-tight text-[#64748B]/90">
                    Verify your password to sign in
                  </p>
                </div>

                <div className="flex items-center gap-2.5 rounded-xl border border-slate-200/80 bg-slate-100/80 px-3.5 py-2.5">
                  <UserCircle2 className="h-5 w-5 shrink-0 text-[#111827]" />
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-xs font-semibold text-[#111827]">
                      {currentUsername}
                    </div>
                    <div className="text-[11px] text-[#64748B]">Pro Office Staff Account</div>
                  </div>
                </div>

                <div>
                  <label className="sr-only" htmlFor="password">
                    Password
                  </label>
                  <div className="relative">
                    <Lock className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[#94A3B8]" />
                    <input
                      id="password"
                      type={showPassword ? "text" : "password"}
                      autoComplete="current-password"
                      placeholder="Enter your password"
                      aria-invalid={Boolean(errors.password)}
                      className={`${SOFT_INPUT_CLASS} pr-10`}
                      {...passwordReg}
                      ref={(el) => {
                        passwordReg.ref(el);
                        passwordInputRef.current = el;
                      }}
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword((prev) => !prev)}
                      aria-label={showPassword ? "Hide typed input" : "Show typed input"}
                      className="absolute right-3 top-1/2 -translate-y-1/2 p-1 text-[#94A3B8] hover:text-[#111827]"
                    >
                      {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                    </button>
                  </div>
                  {errors.password?.message ? (
                    <p className="mt-1.5 px-1 text-xs text-red-600">{errors.password.message}</p>
                  ) : null}
                </div>

                <button type="submit" disabled={isSubmitting} className={DARK_CTA_CLASS}>
                  {isSubmitting ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <Lock className="h-3.5 w-3.5" />
                  )}
                  <span>{isSubmitting ? "Signing in..." : "Sign In to Pro Office"}</span>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    setAuthError(null);
                    setValue("password", "");
                    setStep(1);
                  }}
                  className={SOFT_BACK_CLASS}
                >
                  <ArrowLeft className="h-3.5 w-3.5" /> Back
                </button>
              </div>
            ) : null}
          </form>

          <div className="mt-6 border-t border-dotted border-slate-200 pt-4 text-center">
            <p className="text-[11px] text-[#64748B]">
              Timezone: Asia/Kolkata (IST) &bull; Session-protected internal portal
            </p>
          </div>
        </div>
      </div>
    </div>
  );
}
