import { useState } from 'react';
import { Download, Wifi, WifiOff, X } from 'lucide-react';
import { usePWAInstall } from '../hooks/usePWAInstall';
import { useOnlineStatus } from '../hooks/useOnlineStatus';

interface PWAInstallButtonProps {
  variant?: 'compact';
  appTarget?: 'customer' | 'rider';
}

export function PWAInstallButton({
  variant = 'compact',
  appTarget = 'customer',
}: PWAInstallButtonProps) {
  const { canInstall, isInstalled, isIOS, installing, promptInstall } = usePWAInstall();
  const [showGuide, setShowGuide] = useState(false);
  const isRiderApp = appTarget === 'rider';

  void variant;

  if (isInstalled || (!canInstall && !isIOS)) {
    return null;
  }

  const handleClick = async () => {
    if (canInstall) {
      await promptInstall();
    } else {
      setShowGuide(true);
    }
  };

  return (
    <>
      <button
        type="button"
        onClick={handleClick}
        disabled={installing}
        className="min-h-[38px] px-3 py-1.5 rounded-xl bg-gradient-to-r from-[#D4AF37] to-[#B48A1E] text-[#141416] text-xs font-bold hover:brightness-105 inline-flex items-center gap-1.5 shadow-sm transition-all shrink-0"
        title={isRiderApp ? 'Install Bailen Food Hub Rider' : 'Install Bailen Food Hub'}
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
            {isRiderApp ? 'Install Bailen Food Hub Rider App' : 'Install Bailen Food Hub'}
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
              Open {isRiderApp ? 'the Rider Portal (/rider/login)' : 'Bailen Food Hub'} in{' '}
              <strong>Safari</strong>.
            </li>
            <li>
              Tap the <strong>Share</strong> icon at the bottom of your screen.
            </li>
            <li>
              Scroll down and tap <strong>Add to Home Screen</strong>, then tap <strong>Add</strong>
              {isRiderApp ? ' to create your dedicated BFH Rider icon.' : '.'}
            </li>
          </ol>
        ) : (
          <ol className="text-xs text-zinc-200 space-y-2.5 list-decimal list-inside leading-relaxed">
            <li>
              Open {isRiderApp ? 'the Rider Portal (/rider/login)' : 'Bailen Food Hub'} directly in{' '}
              <strong>Google Chrome</strong> (not an in-app browser).
            </li>
            <li>
              Tap the Chrome menu <strong>⋮</strong> in the top-right corner.
            </li>
            <li>
              Tap <strong>Install app</strong> or <strong>Add to Home screen</strong>, then confirm
              {isRiderApp ? ' to install Bailen Food Hub Rider directly onto your home screen.' : '.'}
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
          <span>Back online — syncing the latest Bailen Food Hub menu and order updates.</span>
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
