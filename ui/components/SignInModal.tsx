import { useEffect } from 'react';
import { motion } from 'motion/react';
import { useMotionPreference } from '../theme/MotionProvider.tsx';
import { SignInPanel } from './SignInPanel.tsx';

interface SignInModalProps {
  open: boolean;
  busy: boolean;
  succeeded: boolean;
  errorMessage: string | null;
  errorCode: string | null;
  onContinueWithGoogle: () => void;
  onTryDemo: () => void;
  onClose: () => void;
}

/**
 * Accessible split-card Sign-In modal dialog (Escape + backdrop click dismissible).
 */
export function SignInModal({
  open,
  busy,
  succeeded,
  errorMessage,
  errorCode,
  onContinueWithGoogle,
  onTryDemo,
  onClose,
}: SignInModalProps) {
  const { isOff, easeSettle } = useMotionPreference();

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !busy) {
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, busy, onClose]);

  if (!open) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="signin-dialog-title"
      className="fixed inset-0 z-50 flex items-center justify-center p-4 sm:p-6"
    >
      {/* Backdrop scrim */}
      <div
        aria-hidden="true"
        onClick={() => {
          if (!busy) onClose();
        }}
        style={{ backgroundColor: 'var(--backdrop-scrim)' }}
        className="fixed inset-0 backdrop-blur-sm"
      />

      {/* Split-card surface */}
      <motion.div
        initial={isOff ? false : { opacity: 0, scale: 0.98, y: 8 }}
        animate={{ opacity: 1, scale: 1, y: 0 }}
        transition={{ duration: 0.18, ease: easeSettle }}
        className="relative z-10 w-full max-w-[780px]"
      >
        <SignInPanel
          busy={busy}
          succeeded={succeeded}
          errorMessage={errorMessage}
          errorCode={errorCode}
          onContinueWithGoogle={onContinueWithGoogle}
          onTryDemo={onTryDemo}
          onClose={onClose}
          showCloseButton
        />
      </motion.div>
    </div>
  );
}
