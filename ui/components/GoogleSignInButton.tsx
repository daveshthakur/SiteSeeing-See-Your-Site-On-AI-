import { Check, Loader2 } from 'lucide-react';
import { useTheme } from '../theme/ThemeProvider.tsx';

interface GoogleSignInButtonProps {
  onClick: () => void;
  busy?: boolean;
  succeeded?: boolean;
  disabled?: boolean;
  className?: string;
}

/**
 * Official 4-color Google "G" mark per Google Identity Branding Guidelines.
 */
function GoogleOfficialGIcon() {
  return (
    <svg
      width="18"
      height="18"
      viewBox="0 0 18 18"
      xmlns="http://www.w3.org/2000/svg"
      aria-hidden="true"
      className="shrink-0"
    >
      <path
        fill="#4285F4"
        d="M17.64 9.20455C17.64 8.56636 17.5827 7.95273 17.4764 7.36364H9V10.845H13.8436C13.635 11.97 13.0009 12.9232 12.0477 13.5614V15.8195H14.9564C16.6582 14.2527 17.64 11.9455 17.64 9.20455Z"
      />
      <path
        fill="#34A853"
        d="M9 18C11.43 18 13.4673 17.1941 14.9564 15.8195L12.0477 13.5614C11.2418 14.1014 10.2109 14.4205 9 14.4205C6.65591 14.4205 4.67182 12.8373 3.96409 10.71H0.957275V13.0418C2.43818 15.9832 5.48182 18 9 18Z"
      />
      <path
        fill="#FBBC05"
        d="M3.96409 10.71C3.78409 10.17 3.68182 9.59318 3.68182 9C3.68182 8.40682 3.78409 7.83 3.96409 7.29V4.95818H0.957275C0.347727 6.17318 0 7.54773 0 9C0 10.4523 0.347727 11.8268 0.957275 13.0418L3.96409 10.71Z"
      />
      <path
        fill="#EA4335"
        d="M9 3.57955C10.3214 3.57955 11.5077 4.03364 12.4405 4.92545L15.0218 2.34409C13.4632 0.891818 11.4259 0 9 0C5.48182 0 2.43818 2.01682 0.957275 4.95818L3.96409 7.29C4.67182 5.16273 6.65591 3.57955 9 3.57955Z"
      />
    </svg>
  );
}

/**
 * Google Sign-In button following official Google Identity Branding Guidelines:
 * - Approved light fill (#FFFFFF / #747775 border / #1F1F1F text) in Light theme
 * - Approved dark fill (#131314 / #8E918F border / #E3E3E3 text) in Dark theme
 * - Google Sans Medium (500) typography stack
 * - Official colored G logo, loading spinner inside button, and settled checkmark state
 */
export function GoogleSignInButton({
  onClick,
  busy = false,
  succeeded = false,
  disabled = false,
  className = '',
}: GoogleSignInButtonProps) {
  const { resolvedTheme } = useTheme();
  const isDark = resolvedTheme === 'dark';

  const variantClasses = isDark
    ? 'bg-[#131314] border-[#8E918F] text-[#E3E3E3] hover:bg-[#1E1F21] active:bg-[#282A2C]'
    : 'bg-[#FFFFFF] border-[#747775] text-[#1F1F1F] hover:bg-[#F8F9FA] active:bg-[#EEEEEE]';

  return (
    <button
      type="button"
      disabled={disabled || busy || succeeded}
      onClick={onClick}
      style={{ fontFamily: "'Google Sans', 'Plus Jakarta Sans', system-ui, -apple-system, sans-serif" }}
      className={`inline-flex min-h-[44px] w-full items-center justify-center gap-3 rounded-[4px] border px-4 py-2.5 text-[14px] leading-5 font-medium tracking-[0.01em] shadow-[0_1px_2px_rgba(0,0,0,0.08)] transition-colors duration-150 disabled:cursor-not-allowed disabled:opacity-75 cursor-pointer whitespace-nowrap select-none ${variantClasses} ${className}`}
    >
      {busy ? (
        <>
          <Loader2
            className="h-[18px] w-[18px] shrink-0 animate-spin text-[#4285F4]"
            aria-hidden="true"
          />
          <span>Signing in…</span>
        </>
      ) : succeeded ? (
        <>
          <Check className="h-[18px] w-[18px] shrink-0 text-[#34A853]" aria-hidden="true" />
          <span>Signed in</span>
        </>
      ) : (
        <>
          <GoogleOfficialGIcon />
          <span>Continue with Google</span>
        </>
      )}
    </button>
  );
}
