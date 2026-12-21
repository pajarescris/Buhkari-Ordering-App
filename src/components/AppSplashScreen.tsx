import { useEffect, useState } from 'react';
import { AlertCircle, RefreshCw } from 'lucide-react';
import { ADMIN_SPLASH_LOGO_URL, BRAND_LOGO_URL, RIDER_SPLASH_LOGO_URL } from '../lib/catalog';

export type SplashStage =
  | 'initializing'
  | 'connecting'
  | 'loading_account'
  | 'ready'
  | 'error';

export type SplashVariant = 'customer' | 'rider' | 'admin';

interface AppSplashScreenProps {
  stage: SplashStage;
  exiting: boolean;
  variant?: SplashVariant;
  errorMessage?: string | null;
  canContinueAsGuest?: boolean;
  onRetry: () => void;
  onContinue?: () => void;
}

const CUSTOMER_STAGE_META: Record<
  Exclude<SplashStage, 'error'>,
  { label: string; progress: number }
> = {
  initializing: {
    label: 'Initializing app...',
    progress: 0.24,
  },
  connecting: {
    label: 'Connecting securely...',
    progress: 0.56,
  },
  loading_account: {
    label: 'Loading your account...',
    progress: 0.84,
  },
  ready: {
    label: 'Almost ready...',
    progress: 1,
  },
};

const RIDER_STAGE_META: Record<
  Exclude<SplashStage, 'error'>,
  { label: string; progress: number }
> = {
  initializing: {
    label: 'Initializing Rider App...',
    progress: 0.26,
  },
  connecting: {
    label: 'Connecting securely...',
    progress: 0.58,
  },
  loading_account: {
    label: 'Loading rider profile...',
    progress: 0.86,
  },
  ready: {
    label: 'Ready to deliver...',
    progress: 1,
  },
};

const ADMIN_STAGE_META: Record<
  Exclude<SplashStage, 'error'>,
  { label: string; progress: number }
> = {
  initializing: {
    label: 'Initializing Admin App...',
    progress: 0.26,
  },
  connecting: {
    label: 'Verifying secure session...',
    progress: 0.58,
  },
  loading_account: {
    label: 'Loading management modules...',
    progress: 0.86,
  },
  ready: {
    label: 'Opening dashboard...',
    progress: 1,
  },
};

export function AppSplashScreen({
  stage,
  exiting,
  variant = 'customer',
  errorMessage,
  canContinueAsGuest = true,
  onRetry,
  onContinue,
}: AppSplashScreenProps) {
  const [logoFailed, setLogoFailed] = useState(false);
  const [retrying, setRetrying] = useState(false);

  const isRider = variant === 'rider';
  const isAdmin = variant === 'admin';
  const isError = stage === 'error';
  const stageMap = isRider
    ? RIDER_STAGE_META
    : isAdmin
    ? ADMIN_STAGE_META
    : CUSTOMER_STAGE_META;
  const meta = isError ? null : stageMap[stage];
  const progressValue = meta ? meta.progress : 0;

  useEffect(() => {
    if (!isError) {
      setRetrying(false);
    }
  }, [isError, stage]);

  const handleRetryClick = () => {
    setRetrying(true);
    onRetry();
    window.setTimeout(() => setRetrying(false), 600);
  };

  if (isAdmin) {
    return (
      <div
        role="status"
        aria-live="polite"
        aria-busy={!isError && !exiting}
        aria-label={
          isError
            ? 'Admin startup connection issue'
            : `Bailen Food Hub Admin is loading: ${meta?.label || ''}`
        }
        data-splash-variant="admin"
        data-splash-stage={stage}
        data-splash-exiting={exiting ? 'true' : 'false'}
        className={`bfh-splash-root fixed inset-0 z-[100] flex flex-col items-center justify-between overflow-y-auto overflow-x-hidden select-none bg-[#060608] text-[#FAF6EE] transition-opacity duration-200 ease-out ${
          exiting ? 'opacity-0 pointer-events-none' : 'opacity-100'
        }`}
      >
        {/* Premium Black backdrop with subtle golden and red radial gradient lighting */}
        <div aria-hidden="true" className="pointer-events-none fixed inset-0 overflow-hidden">
          <div
            className="absolute inset-0"
            style={{
              background:
                'radial-gradient(ellipse 92% 68% at 50% 40%, #210A0C 0%, #0F090A 46%, #060608 100%)',
            }}
          />
          <div
            className="bfh-splash-ambient absolute left-1/2 top-[38%] -translate-x-1/2 -translate-y-1/2 h-[370px] w-[370px] sm:h-[470px] sm:w-[470px] rounded-full blur-3xl"
            style={{
              background:
                'radial-gradient(circle, rgba(245, 158, 11, 0.20) 0%, rgba(185, 28, 28, 0.20) 45%, transparent 74%)',
            }}
          />
          <div
            className="absolute left-1/2 top-[36%] -translate-x-1/2 -translate-y-1/2 h-[230px] w-[230px] sm:h-[280px] sm:w-[280px] rounded-full blur-2xl"
            style={{
              background:
                'radial-gradient(circle, rgba(251, 191, 36, 0.20) 0%, rgba(153, 27, 27, 0.14) 55%, transparent 76%)',
            }}
          />
          <div
            className="absolute inset-x-0 top-0 h-[2px]"
            style={{
              background:
                'linear-gradient(90deg, transparent 0%, #991B1B 24%, #F59E0B 50%, #991B1B 76%, transparent 100%)',
            }}
          />
        </div>

        {/* Top safe-area spacer */}
        <div aria-hidden="true" className="relative z-10 w-full flex-1 min-h-4 max-h-20" />

        {/* Center focal composition: uploaded Admin logo + heading + subtitle + gold loader */}
        <div className="relative z-10 w-full max-w-sm px-3 flex flex-col items-center text-center">
          <div className="bfh-splash-logo-enter relative flex items-center justify-center mb-6 sm:mb-7">
            <div
              aria-hidden="true"
              className="absolute -inset-4 rounded-[28%]"
              style={{
                background:
                  'radial-gradient(circle, rgba(245, 158, 11, 0.26) 0%, rgba(185, 28, 28, 0.18) 54%, transparent 76%)',
              }}
            />
            <div
              className="relative flex items-center justify-center rounded-[24%] p-[2.2%]"
              style={{
                width: 'clamp(142px, 39vw, 196px)',
                height: 'clamp(142px, 39vw, 196px)',
                background:
                  'radial-gradient(circle at 50% 42%, #1B1012 0%, #0D090A 72%, #060608 100%)',
                boxShadow:
                  '0 0 0 1px rgba(245, 190, 68, 0.45), 0 0 0 6px rgba(153, 27, 27, 0.16), 0 22px 56px -14px rgba(0, 0, 0, 0.94), 0 0 44px -6px rgba(245, 158, 11, 0.24)',
              }}
            >
              {logoFailed ? (
                <div className="w-full h-full rounded-[22%] bg-[#141416] flex flex-col items-center justify-center text-[#FBBF24] px-3">
                  <span className="font-display text-lg font-bold leading-tight">BFH</span>
                  <span className="text-[11px] font-bold tracking-[0.18em] text-amber-300 uppercase mt-0.5">
                    Admin
                  </span>
                </div>
              ) : (
                <img
                  src={ADMIN_SPLASH_LOGO_URL}
                  alt="Bailen Food Hub Admin"
                  width={196}
                  height={196}
                  decoding="async"
                  fetchPriority="high"
                  referrerPolicy="no-referrer"
                  onError={() => setLogoFailed(true)}
                  className="w-full h-full object-contain"
                />
              )}
            </div>
          </div>

          <div className="bfh-splash-text-enter space-y-2 mb-8 sm:mb-9">
            <h1
              className="font-display font-bold uppercase text-[#FAF6EE] leading-[1.18] tracking-[0.06em]"
              style={{
                fontSize: 'clamp(1.20rem, 4.8vw, 1.58rem)',
                textWrap: 'balance',
                textShadow: '0 2px 24px rgba(245, 158, 11, 0.24)',
              }}
            >
              BAILEN FOOD HUB ADMIN
            </h1>
            <p className="text-[13px] sm:text-sm font-medium text-[#F2CE74] tracking-[0.03em]">
              Management Dashboard
            </p>
          </div>

          {isError ? (
            <div className="w-full max-w-[300px] flex flex-col items-center gap-4">
              <div className="w-full rounded-2xl bg-white/[0.04] border border-amber-500/25 px-4 py-3.5 text-center space-y-1.5">
                <div className="flex items-center justify-center gap-2 text-amber-300">
                  <AlertCircle className="w-4 h-4 shrink-0" />
                  <p className="text-sm font-semibold">Unable to finish startup</p>
                </div>
                <p className="text-xs leading-relaxed text-zinc-300">
                  {errorMessage ||
                    'The connection is taking longer than expected. Check your internet connection and try again.'}
                </p>
              </div>

              <div className="flex flex-col w-full gap-2.5">
                <button
                  type="button"
                  onClick={handleRetryClick}
                  disabled={retrying}
                  className="w-full min-h-[44px] px-5 py-2.5 rounded-xl bg-[#991B1B] hover:bg-[#B91C1C] active:bg-[#7F1D1D] text-[#FAF6EE] text-sm font-semibold tracking-[0.01em] flex items-center justify-center gap-2 shadow-lg shadow-black/40 border border-amber-400/25 disabled:opacity-70"
                >
                  <RefreshCw className={`w-4 h-4 shrink-0 ${retrying ? 'animate-spin' : ''}`} />
                  <span>{retrying ? 'Retrying...' : 'Try Again'}</span>
                </button>

                {canContinueAsGuest && onContinue && (
                  <button
                    type="button"
                    onClick={onContinue}
                    className="w-full min-h-[44px] px-5 py-2.5 rounded-xl bg-white/[0.05] hover:bg-white/[0.09] text-zinc-200 text-sm font-medium border border-white/10"
                  >
                    Continue to Admin
                  </button>
                )}
              </div>
            </div>
          ) : (
            <div className="bfh-splash-progress-enter w-full max-w-[264px] sm:max-w-[288px] flex flex-col items-center gap-3">
              {/* Sleek gold loading indicator (compositor-only scaleX + subtle gold shimmer) */}
              <div
                role="progressbar"
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={Math.round(progressValue * 100)}
                className="relative w-full h-[4px] rounded-full bg-white/[0.10] overflow-hidden"
              >
                <div
                  className="bfh-splash-bar-fill absolute inset-0 origin-left rounded-full"
                  style={{
                    transform: `scaleX(${progressValue})`,
                    background:
                      'linear-gradient(90deg, #B45309 0%, #D97706 36%, #F59E0B 72%, #FDE68A 100%)',
                  }}
                />
                {stage !== 'ready' && (
                  <div
                    aria-hidden="true"
                    className="bfh-splash-shimmer absolute inset-y-0 w-24"
                    style={{
                      background:
                        'linear-gradient(90deg, transparent 0%, rgba(254, 243, 199, 0.72) 50%, transparent 100%)',
                    }}
                  />
                )}
              </div>

              <div className="flex items-center justify-center gap-2 min-h-[1rem]">
                <span
                  aria-hidden="true"
                  className="w-1.5 h-1.5 rounded-full bg-[#FBBF24] animate-pulse"
                />
                <p className="text-xs font-medium text-zinc-300 tracking-[0.015em]">
                  {meta?.label}
                </p>
              </div>
            </div>
          )}
        </div>

        {/* Bottom safe-area signature */}
        <div className="relative z-10 w-full flex-1 min-h-8 flex flex-col items-center justify-end pb-1">
          <div className="flex items-center gap-3 w-full max-w-[220px] mb-2" aria-hidden="true">
            <div className="h-px flex-1 bg-gradient-to-r from-transparent to-[#F59E0B]/45" />
            <div className="h-px flex-1 bg-gradient-to-l from-transparent to-[#F59E0B]/45" />
          </div>
          <p className="text-[11px] font-medium text-zinc-400 tracking-[0.08em] uppercase">
            Bailen Food Hub · Administration
          </p>
        </div>
      </div>
    );
  }

  if (isRider) {
    return (
      <div
        role="status"
        aria-live="polite"
        aria-busy={!isError && !exiting}
        aria-label={
          isError
            ? 'Rider startup connection issue'
            : `Bailen Food Hub Rider is loading: ${meta?.label || ''}`
        }
        data-splash-variant="rider"
        data-splash-stage={stage}
        data-splash-exiting={exiting ? 'true' : 'false'}
        className={`bfh-splash-root fixed inset-0 z-[100] flex flex-col items-center justify-between overflow-y-auto overflow-x-hidden select-none bg-[#070709] text-[#FAF6EE] transition-opacity duration-200 ease-out ${
          exiting ? 'opacity-0 pointer-events-none' : 'opacity-100'
        }`}
      >
        {/* Premium Black, Red, and Gold layered radial backdrop */}
        <div aria-hidden="true" className="pointer-events-none fixed inset-0 overflow-hidden">
          <div
            className="absolute inset-0"
            style={{
              background:
                'radial-gradient(ellipse 90% 68% at 50% 40%, #240B0E 0%, #110B0D 46%, #070709 100%)',
            }}
          />
          <div
            className="bfh-splash-ambient absolute left-1/2 top-[38%] -translate-x-1/2 -translate-y-1/2 h-[360px] w-[360px] sm:h-[460px] sm:w-[460px] rounded-full blur-3xl"
            style={{
              background:
                'radial-gradient(circle, rgba(185, 28, 28, 0.28) 0%, rgba(245, 158, 11, 0.14) 44%, transparent 74%)',
            }}
          />
          <div
            className="absolute left-1/2 top-[36%] -translate-x-1/2 -translate-y-1/2 h-[220px] w-[220px] sm:h-[270px] sm:w-[270px] rounded-full blur-2xl"
            style={{
              background:
                'radial-gradient(circle, rgba(251, 191, 36, 0.18) 0%, rgba(153, 27, 27, 0.12) 55%, transparent 76%)',
            }}
          />
          <div
            className="absolute inset-x-0 top-0 h-[2px]"
            style={{
              background:
                'linear-gradient(90deg, transparent 0%, #991B1B 25%, #F59E0B 50%, #991B1B 75%, transparent 100%)',
            }}
          />
        </div>

        {/* Top safe-area spacer */}
        <div aria-hidden="true" className="relative z-10 w-full flex-1 min-h-4 max-h-20" />

        {/* Center Rider emblem + heading + tagline + smooth loader */}
        <div className="relative z-10 w-full max-w-sm px-3 flex flex-col items-center text-center">
          <div className="bfh-splash-logo-enter relative flex items-center justify-center mb-6 sm:mb-7">
            <div
              aria-hidden="true"
              className="absolute -inset-4 rounded-[28%]"
              style={{
                background:
                  'radial-gradient(circle, rgba(245, 158, 11, 0.28) 0%, rgba(185, 28, 28, 0.16) 54%, transparent 74%)',
              }}
            />
            <div
              className="relative flex items-center justify-center rounded-[24%] p-[2.2%]"
              style={{
                width: 'clamp(142px, 39vw, 196px)',
                height: 'clamp(142px, 39vw, 196px)',
                background:
                  'radial-gradient(circle at 50% 42%, #1D1214 0%, #0E0B0C 72%, #070709 100%)',
                boxShadow:
                  '0 0 0 1px rgba(245, 190, 68, 0.52), 0 0 0 6px rgba(153, 27, 27, 0.20), 0 22px 56px -14px rgba(0, 0, 0, 0.94), 0 0 44px -6px rgba(245, 158, 11, 0.24)',
              }}
            >
              {logoFailed ? (
                <div className="w-full h-full rounded-[22%] bg-[#141416] flex flex-col items-center justify-center text-[#FBBF24] px-3">
                  <span className="font-display text-lg font-bold leading-tight">BFH</span>
                  <span className="text-[11px] font-bold tracking-[0.18em] text-red-400 uppercase mt-0.5">
                    Rider
                  </span>
                </div>
              ) : (
                <img
                  src={RIDER_SPLASH_LOGO_URL}
                  alt="Bailen Food Hub Rider"
                  width={196}
                  height={196}
                  decoding="async"
                  fetchPriority="high"
                  referrerPolicy="no-referrer"
                  onError={() => setLogoFailed(true)}
                  className="w-full h-full object-contain"
                />
              )}
            </div>
          </div>

          <div className="bfh-splash-text-enter space-y-2.5 mb-8 sm:mb-9">
            <h1
              className="font-display font-bold uppercase text-[#FAF6EE] leading-[1.18] tracking-[0.06em]"
              style={{
                fontSize: 'clamp(1.22rem, 4.9vw, 1.62rem)',
                textWrap: 'balance',
                textShadow: '0 2px 24px rgba(245, 158, 11, 0.22)',
              }}
            >
              BAILEN FOOD HUB RIDER
            </h1>
            <p className="text-[13px] sm:text-sm font-medium text-[#E8C97E] tracking-[0.025em]">
              Delivering Happiness Across Bailen
            </p>
          </div>

          {isError ? (
            <div className="w-full max-w-[300px] flex flex-col items-center gap-4">
              <div className="w-full rounded-2xl bg-white/[0.04] border border-amber-500/25 px-4 py-3.5 text-center space-y-1.5">
                <div className="flex items-center justify-center gap-2 text-amber-300">
                  <AlertCircle className="w-4 h-4 shrink-0" />
                  <p className="text-sm font-semibold">Unable to finish startup</p>
                </div>
                <p className="text-xs leading-relaxed text-zinc-300">
                  {errorMessage ||
                    'The connection is taking longer than expected. Check your internet connection and try again.'}
                </p>
              </div>

              <div className="flex flex-col w-full gap-2.5">
                <button
                  type="button"
                  onClick={handleRetryClick}
                  disabled={retrying}
                  className="w-full min-h-[44px] px-5 py-2.5 rounded-xl bg-[#991B1B] hover:bg-[#B91C1C] active:bg-[#7F1D1D] text-[#FAF6EE] text-sm font-semibold tracking-[0.01em] flex items-center justify-center gap-2 shadow-lg shadow-black/40 border border-amber-400/25 disabled:opacity-70"
                >
                  <RefreshCw className={`w-4 h-4 shrink-0 ${retrying ? 'animate-spin' : ''}`} />
                  <span>{retrying ? 'Retrying...' : 'Try Again'}</span>
                </button>

                {canContinueAsGuest && onContinue && (
                  <button
                    type="button"
                    onClick={onContinue}
                    className="w-full min-h-[44px] px-5 py-2.5 rounded-xl bg-white/[0.05] hover:bg-white/[0.09] text-zinc-200 text-sm font-medium border border-white/10"
                  >
                    Continue to Rider App
                  </button>
                )}
              </div>
            </div>
          ) : (
            <div className="bfh-splash-progress-enter w-full max-w-[264px] sm:max-w-[288px] flex flex-col items-center gap-3">
              {/* Slim red-to-gold progress bar */}
              <div
                role="progressbar"
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={Math.round(progressValue * 100)}
                className="relative w-full h-[4px] rounded-full bg-white/[0.10] overflow-hidden"
              >
                <div
                  className="bfh-splash-bar-fill absolute inset-0 origin-left rounded-full"
                  style={{
                    transform: `scaleX(${progressValue})`,
                    background:
                      'linear-gradient(90deg, #991B1B 0%, #DC2626 42%, #F59E0B 82%, #FCD34D 100%)',
                  }}
                />
                {stage !== 'ready' && (
                  <div
                    aria-hidden="true"
                    className="bfh-splash-shimmer absolute inset-y-0 w-24"
                    style={{
                      background:
                        'linear-gradient(90deg, transparent 0%, rgba(254, 240, 138, 0.58) 50%, transparent 100%)',
                    }}
                  />
                )}
              </div>

              <div className="flex items-center justify-center gap-2 min-h-[1rem]">
                <span
                  aria-hidden="true"
                  className="w-1.5 h-1.5 rounded-full bg-[#F59E0B] animate-pulse"
                />
                <p className="text-xs font-medium text-zinc-300 tracking-[0.015em]">
                  {meta?.label}
                </p>
              </div>
            </div>
          )}
        </div>

        {/* Bottom safe-area signature */}
        <div className="relative z-10 w-full flex-1 min-h-8 flex flex-col items-center justify-end pb-1">
          <div className="flex items-center gap-3 w-full max-w-[220px] mb-2" aria-hidden="true">
            <div className="h-px flex-1 bg-gradient-to-r from-transparent to-[#F59E0B]/40" />
            <div className="h-px flex-1 bg-gradient-to-l from-transparent to-[#F59E0B]/40" />
          </div>
          <p className="text-[11px] font-medium text-zinc-400 tracking-[0.08em] uppercase">
            BFH Rider · Bailen, Cavite
          </p>
        </div>
      </div>
    );
  }

  return (
    <div
      role="status"
      aria-live="polite"
      aria-busy={!isError && !exiting}
      aria-label={isError ? 'Startup connection issue' : `Bailen Food Hub is loading: ${meta?.label || ''}`}
      data-splash-stage={stage}
      data-splash-exiting={exiting ? 'true' : 'false'}
      className={`bfh-splash-root fixed inset-0 z-[100] flex flex-col items-center justify-between overflow-y-auto overflow-x-hidden select-none bg-[#0A0A0C] text-[#FAF6EE] transition-opacity duration-200 ease-out ${
        exiting ? 'opacity-0 pointer-events-none' : 'opacity-100'
      }`}
    >
      {/* Subtle dark charcoal radial base + restrained crimson & gold glows behind logo */}
      <div
        aria-hidden="true"
        className="pointer-events-none fixed inset-0 overflow-hidden"
      >
        <div
          className="absolute inset-0"
          style={{
            background:
              'radial-gradient(ellipse 85% 65% at 50% 42%, #171412 0%, #0E0D0E 48%, #09090B 100%)',
          }}
        />
        <div
          className="bfh-splash-ambient absolute left-1/2 top-[38%] -translate-x-1/2 -translate-y-1/2 h-[340px] w-[340px] sm:h-[440px] sm:w-[440px] rounded-full blur-3xl"
          style={{
            background:
              'radial-gradient(circle, rgba(245, 158, 11, 0.16) 0%, rgba(185, 28, 28, 0.13) 42%, transparent 74%)',
          }}
        />
        <div
          className="absolute left-1/2 top-[36%] -translate-x-1/2 -translate-y-1/2 h-[220px] w-[220px] sm:h-[260px] sm:w-[260px] rounded-full blur-2xl"
          style={{
            background:
              'radial-gradient(circle, rgba(251, 191, 36, 0.14) 0%, rgba(153, 27, 27, 0.08) 55%, transparent 75%)',
          }}
        />
      </div>

      {/* Top safe-area spacer for balanced vertical optical centering */}
      <div aria-hidden="true" className="relative z-10 w-full flex-1 min-h-4 max-h-20" />

      {/* Center focal composition: logo + brand wordmark + progress / error state */}
      <div className="relative z-10 w-full max-w-sm px-2 flex flex-col items-center text-center">
        {/* Prominent original logo inside soft golden ring with zero cropping */}
        <div className="bfh-splash-logo-enter relative flex items-center justify-center mb-6 sm:mb-7">
          {/* Soft golden halo directly behind circular logo rim */}
          <div
            aria-hidden="true"
            className="absolute -inset-3 rounded-full"
            style={{
              background:
                'radial-gradient(circle, rgba(251, 191, 36, 0.24) 0%, rgba(217, 119, 6, 0.08) 56%, transparent 74%)',
            }}
          />
          <div
            className="relative flex items-center justify-center rounded-full bg-[#FFFDF8] p-[3.5%]"
            style={{
              width: 'clamp(126px, 34vw, 174px)',
              height: 'clamp(126px, 34vw, 174px)',
              boxShadow:
                '0 0 0 1.5px rgba(245, 190, 68, 0.62), 0 0 0 5px rgba(245, 158, 11, 0.08), 0 18px 48px -12px rgba(0, 0, 0, 0.85), 0 0 36px -4px rgba(245, 158, 11, 0.22)',
            }}
          >
            {logoFailed ? (
              <div className="w-full h-full rounded-full bg-[#18181B] flex flex-col items-center justify-center text-[#FBBF24] px-3">
                <span className="font-display text-xl font-bold leading-tight">Bailen</span>
                <span className="text-[11px] font-semibold tracking-wider text-zinc-200 mt-0.5">
                  Food Hub
                </span>
              </div>
            ) : (
              <img
                src={BRAND_LOGO_URL}
                alt="Bailen Food Hub"
                width={174}
                height={174}
                decoding="async"
                fetchPriority="high"
                referrerPolicy="no-referrer"
                onError={() => setLogoFailed(true)}
                className="w-full h-full object-contain rounded-full"
              />
            )}
          </div>
        </div>

        {/* App name & quiet unboxed tagline */}
        <div className="bfh-splash-text-enter space-y-2 mb-8 sm:mb-9">
          <h1
            className="font-display font-bold text-[#FAF6EE] leading-[1.12] tracking-[0.01em]"
            style={{
              fontSize: 'clamp(1.75rem, 6.2vw, 2.35rem)',
              textWrap: 'balance',
              textShadow: '0 2px 24px rgba(245, 158, 11, 0.14)',
            }}
          >
            Bailen Food Hub
          </h1>
          <div className="flex items-center justify-center gap-2 text-[13px] sm:text-sm font-medium text-[#D6C6A5] tracking-[0.02em]">
            <span>Order</span>
            <span aria-hidden="true" className="text-[#F59E0B]/70">·</span>
            <span>Enjoy</span>
            <span aria-hidden="true" className="text-[#F59E0B]/70">·</span>
            <span>Be Happy</span>
          </div>
        </div>

        {/* Active loading state OR graceful error / retry controls */}
        {isError ? (
          <div className="w-full max-w-[300px] flex flex-col items-center gap-4">
            <div className="w-full rounded-2xl bg-white/[0.04] border border-amber-500/25 px-4 py-3.5 text-center space-y-1.5">
              <div className="flex items-center justify-center gap-2 text-amber-300">
                <AlertCircle className="w-4 h-4 shrink-0" />
                <p className="text-sm font-semibold">Unable to finish startup</p>
              </div>
              <p className="text-xs leading-relaxed text-zinc-300">
                {errorMessage ||
                  'The connection is taking longer than expected. Check your internet connection and try again.'}
              </p>
            </div>

            <div className="flex flex-col w-full gap-2.5">
              <button
                type="button"
                onClick={handleRetryClick}
                disabled={retrying}
                className="w-full min-h-[44px] px-5 py-2.5 rounded-xl bg-[#991B1B] hover:bg-[#B91C1C] active:bg-[#7F1D1D] text-[#FAF6EE] text-sm font-semibold tracking-[0.01em] flex items-center justify-center gap-2 shadow-lg shadow-black/40 border border-amber-400/20 disabled:opacity-70"
              >
                <RefreshCw className={`w-4 h-4 shrink-0 ${retrying ? 'animate-spin' : ''}`} />
                <span>{retrying ? 'Retrying...' : 'Try Again'}</span>
              </button>

              {canContinueAsGuest && onContinue && (
                <button
                  type="button"
                  onClick={onContinue}
                  className="w-full min-h-[44px] px-5 py-2.5 rounded-xl bg-white/[0.05] hover:bg-white/[0.09] text-zinc-200 text-sm font-medium border border-white/10"
                >
                  Continue to App
                </button>
              )}
            </div>
          </div>
        ) : (
          <div className="bfh-splash-progress-enter w-full max-w-[264px] sm:max-w-[288px] flex flex-col items-center gap-3">
            {/* Short primary tagline */}
            <p className="text-[13px] sm:text-sm font-medium text-zinc-200 tracking-[0.01em]">
              Preparing your food experience...
            </p>

            {/* Slim red-to-gold progress bar (compositor-only scaleX + optional subtle sheen) */}
            <div
              role="progressbar"
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={Math.round(progressValue * 100)}
              className="relative w-full h-[3.5px] rounded-full bg-white/[0.10] overflow-hidden"
            >
              <div
                className="bfh-splash-bar-fill absolute inset-0 origin-left rounded-full"
                style={{
                  transform: `scaleX(${progressValue})`,
                  background:
                    'linear-gradient(90deg, #991B1B 0%, #DC2626 44%, #F59E0B 82%, #FCD34D 100%)',
                }}
              />
              {stage !== 'ready' && (
                <div
                  aria-hidden="true"
                  className="bfh-splash-shimmer absolute inset-y-0 w-24"
                  style={{
                    background:
                      'linear-gradient(90deg, transparent 0%, rgba(254, 240, 138, 0.55) 50%, transparent 100%)',
                  }}
                />
              )}
            </div>

            {/* Real startup stage label */}
            <p className="text-xs font-medium text-zinc-400 tracking-[0.015em] min-h-[1rem]">
              {meta?.label}
            </p>
          </div>
        )}
      </div>

      {/* Bottom safe-area anchored quiet brand signature */}
      <div className="relative z-10 w-full flex-1 min-h-8 flex flex-col items-center justify-end pb-1">
        <div className="flex items-center gap-3 w-full max-w-[220px] mb-2" aria-hidden="true">
          <div className="h-px flex-1 bg-gradient-to-r from-transparent to-[#F59E0B]/35" />
          <div className="h-px flex-1 bg-gradient-to-l from-transparent to-[#F59E0B]/35" />
        </div>
        <p className="text-[11px] font-medium text-zinc-400 tracking-[0.06em]">
          General Emilio Aguinaldo, Cavite
        </p>
      </div>
    </div>
  );
}
