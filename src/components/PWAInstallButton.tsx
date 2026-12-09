import { useState } from 'react';
import { CheckCircle2, Download, Share2, Smartphone, Wifi, WifiOff, X } from 'lucide-react';
import { usePWAInstall } from '../hooks/usePWAInstall';
import { useOnlineStatus } from '../hooks/useOnlineStatus';

interface PWAInstallButtonProps {
  variant?: 'compact' | 'card';
  appTarget?: 'customer' | 'rider';
}

export function PWAInstallButton({
  variant = 'compact',
  appTarget = 'customer',
}: PWAInstallButtonProps) {
  const { canInstall, isInstalled, isIOS, installing, promptInstall } = usePWAInstall();
  const [showGuide, setShowGuide] = useState(false);
  const isRiderApp = appTarget === 'rider';

  const appName = isRiderApp ? 'BUHKARI Rider' : 'BUHKARI HOUSE';
  const installTitle = isRiderApp ? 'Install BUHKARI Rider App' : 'Install BUHKARI HOUSE App';
  const installDescription = isRiderApp
    ? 'Add the standalone BUHKARI Rider app to your phone home screen for one-tap access directly to Rider Login, live order alerts, and COD collection tracking.'
    : 'Add BUHKARI HOUSE to your Android or desktop home screen for full-screen standalone access, instant dish updates, and faster COD ordering in Bailen.';

  if (isInstalled) {
    if (variant === 'compact') return null;
    return (
      <div
        className={`rounded-2xl border p-4 flex items-center gap-3 ${
          isRiderApp
            ? 'border-emerald-700/60 bg-emerald-950/40'
            : 'border-emerald-200 bg-emerald-50/70'
        }`}
      >
        <div
          className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 ${
            isRiderApp
              ? 'bg-emerald-900/60 text-emerald-300'
              : 'bg-emerald-100 text-emerald-700'
          }`}
        >
          <CheckCircle2 className="w-5 h-5" />
        </div>
        <div className="min-w-0">
          <p
            className={`text-sm font-bold ${
              isRiderApp ? 'text-emerald-200' : 'text-emerald-950'
            }`}
          >
            {appName} App Installed
          </p>
          <p className={`text-xs ${isRiderApp ? 'text-emerald-300/80' : 'text-emerald-800'}`}>
            {isRiderApp
              ? 'Running in standalone rider app mode with live dispatch & COD sync.'
              : 'Running in standalone app mode with automatic real-time menu & order updates.'}
          </p>
        </div>
      </div>
    );
  }

  const handleClick = async () => {
    if (canInstall) {
      await promptInstall();
    } else {
      setShowGuide(true);
    }
  };

  if (variant === 'compact') {
    if (!canInstall && !isIOS) return null;
    return (
      <>
        <button
          type="button"
          onClick={handleClick}
          disabled={installing}
          className="min-h-[38px] px-3 py-1.5 rounded-xl bg-gradient-to-r from-[#D4AF37] to-[#B48A1E] text-[#141416] text-xs font-bold hover:brightness-105 inline-flex items-center gap-1.5 shadow-sm transition-all shrink-0"
          title={installTitle}
        >
          <Download className="w-3.5 h-3.5" />
          <span className="hidden sm:inline">{isRiderApp ? 'Install Rider App' : 'Install App'}</span>
        </button>

        {showGuide && (
          <InstallGuideModal
            isIOS={isIOS}
            isRiderApp={isRiderApp}
            onClose={() => setShowGuide(false)}
          />
        )}
      </>
    );
  }

  return (
    <>
      <section
        className={`rounded-2xl border text-white p-5 space-y-3 shadow-sm ${
          isRiderApp
            ? 'border-amber-500/35 bg-gradient-to-br from-[#1C1C20] via-[#1B1616] to-[#2B1212]'
            : 'border-amber-200/80 bg-gradient-to-br from-[#141416] via-[#1C1614] to-[#2B1212]'
        }`}
      >
        <div className="flex items-start gap-3">
          <div className="w-11 h-11 rounded-xl bg-amber-400/15 border border-amber-400/30 text-amber-300 flex items-center justify-center shrink-0">
            <Smartphone className="w-5 h-5" />
          </div>
          <div className="flex-1 min-w-0">
            <h3 className="font-display text-base font-bold text-white">{installTitle}</h3>
            <p className="text-xs text-zinc-300 mt-0.5 leading-relaxed">{installDescription}</p>
          </div>
        </div>

        <button
          type="button"
          onClick={handleClick}
          disabled={installing}
          className="w-full min-h-[46px] px-4 py-2.5 rounded-xl bg-gradient-to-r from-[#D4AF37] to-[#C6972C] text-[#141416] text-sm font-bold hover:brightness-105 inline-flex items-center justify-center gap-2 transition-all disabled:opacity-60"
        >
          {canInstall ? (
            <>
              <Download className="w-4 h-4" />
              <span>
                {installing
                  ? 'Installing...'
                  : isRiderApp
                  ? 'Install Rider App on Phone'
                  : 'Install App on Device'}
              </span>
            </>
          ) : (
            <>
              <Share2 className="w-4 h-4" />
              <span>
                How to Install {isRiderApp ? 'Rider App ' : ''}on {isIOS ? 'iPhone / iPad' : 'Chrome'}
              </span>
            </>
          )}
        </button>
      </section>

      {showGuide && (
        <InstallGuideModal
          isIOS={isIOS}
          isRiderApp={isRiderApp}
          onClose={() => setShowGuide(false)}
        />
      )}
    </>
  );
}

function InstallGuideModal({
  isIOS,
  isRiderApp,
  onClose,
}: {
  isIOS: boolean;
  isRiderApp: boolean;
  onClose: () => void;
}) {
  return (
    <div className="fixed inset-0 z-[70] bg-black/70 backdrop-blur-xs flex items-center justify-center p-4">
      <div className="w-full max-w-sm rounded-2xl bg-[#141416] border border-amber-500/30 text-white p-5 space-y-4 shadow-2xl">
        <div className="flex items-center justify-between">
          <h3 className="font-display text-base font-bold text-amber-300">
            {isRiderApp ? 'Install BUHKARI Rider App' : 'Install BUHKARI HOUSE'}
          </h3>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close install instructions"
            className="w-8 h-8 rounded-lg text-zinc-400 hover:text-white hover:bg-white/10 flex items-center justify-center"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {isIOS ? (
          <ol className="text-xs text-zinc-200 space-y-2.5 list-decimal list-inside leading-relaxed">
            <li>
              Open {isRiderApp ? 'the Rider Portal (/rider/login)' : 'BUHKARI HOUSE'} in{' '}
              <strong>Safari</strong>.
            </li>
            <li>
              Tap the <strong>Share</strong> icon at the bottom of your screen.
            </li>
            <li>
              Scroll down and tap <strong>Add to Home Screen</strong>, then tap <strong>Add</strong>
              {isRiderApp ? ' to create your dedicated BH Rider icon.' : '.'}
            </li>
          </ol>
        ) : (
          <ol className="text-xs text-zinc-200 space-y-2.5 list-decimal list-inside leading-relaxed">
            <li>
              Open {isRiderApp ? 'the Rider Portal (/rider/login)' : 'BUHKARI HOUSE'} directly in{' '}
              <strong>Google Chrome</strong> (not an in-app browser).
            </li>
            <li>
              Tap the Chrome menu <strong>⋮</strong> in the top-right corner.
            </li>
            <li>
              Tap <strong>Install app</strong> or <strong>Add to Home screen</strong>, then confirm
              {isRiderApp ? ' to install BUHKARI Rider directly onto your home screen.' : '.'}
            </li>
          </ol>
        )}

        <button
          type="button"
          onClick={onClose}
          className="w-full min-h-[42px] rounded-xl bg-[#991B1B] text-white text-xs font-bold hover:bg-[#7F1D1D]"
        >
          Got it
        </button>
      </div>
    </div>
  );
}

export function OfflineStatusBanner() {
  const { isOnline, justReconnected } = useOnlineStatus();

  if (isOnline && !justReconnected) return null;

  return (
    <div
      role="status"
      aria-live="polite"
      className={`w-full px-4 py-2 text-xs font-medium flex items-center justify-center gap-2 text-center ${
        isOnline
          ? 'bg-emerald-700 text-white'
          : 'bg-[#141416] border-b border-amber-500/40 text-amber-200'
      }`}
    >
      {isOnline ? (
        <>
          <Wifi className="w-3.5 h-3.5 shrink-0" />
          <span>Back online — syncing the latest BUHKARI HOUSE menu and order updates.</span>
        </>
      ) : (
        <>
          <WifiOff className="w-3.5 h-3.5 shrink-0 text-amber-400" />
          <span>
            You are offline. Ordering, live tracking, and chat require an internet connection.
          </span>
        </>
      )}
    </div>
  );
}
