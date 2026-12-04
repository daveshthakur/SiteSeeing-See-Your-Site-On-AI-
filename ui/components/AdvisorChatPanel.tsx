import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowUpRight,
  FileSearch,
  Loader2,
  LogIn,
  Send,
  Sparkles,
  Trash2,
} from 'lucide-react';
import type { AdvisorEvidenceRef } from '../../analysis/advisorContext.ts';
import { buildContentBriefCards, type ContentBriefCard } from '../../analysis/contentBriefs.ts';
import type { SightlineProject } from '../../analysis/types.ts';
import { ADVISOR_DAILY_CAP } from '../../config/limits.ts';
import type { SavedAdvisorTurnDoc } from '../../server/featureDFirestore.ts';
import { MotionSurface } from './MotionPrimitives.tsx';

interface AdvisorQuotaInfo {
  dateKey: string;
  used: number;
  cap: number;
  remaining: number;
}

interface GlobalCeilingInfo {
  datePacific: string;
  used: number;
  ceiling: number;
  remaining: number;
  reached: boolean;
}

interface AdvisorChatPanelProps {
  project: SightlineProject;
  projectId: string | null;
  isSignedIn: boolean;
  isMockMode: boolean;
  getIdToken: () => Promise<string | null>;
  pendingPrompt: string | null;
  onConsumePendingPrompt: () => void;
  onSignIn: () => void;
  onGoToSetup: () => void;
  onOpenBriefsTab: () => void;
  onOpenPageCheckFinding: (findingId: string) => void;
  onInspectEvidence: (title: string, answerIds: string[], subtitle?: string) => void;
}

const STARTER_CHIPS = [
  'Why am I missing from this question?',
  'What should I fix first?',
  'Draft an FAQ for this gap',
  'Explain my page check',
];

const EVIDENCE_TOKEN_RE = /(\[E\d+\])/g;

/**
 * Renders plain inert text (no dangerouslySetInnerHTML) and converts verified [E#]
 * evidence tokens into clickable buttons that open the exact Evidence Drawer or Page Check finding.
 */
function GroundedPlainText({
  text,
  evidenceRefs,
  onSelectEvidence,
}: {
  text: string;
  evidenceRefs: Record<string, AdvisorEvidenceRef>;
  onSelectEvidence: (ref: AdvisorEvidenceRef) => void;
}) {
  const lines = text.split('\n');
  return (
    <div className="space-y-2 text-xs leading-relaxed text-[var(--text-primary)]">
      {lines.map((line, lineIdx) => {
        if (!line.trim()) return <div key={lineIdx} className="h-1" />;
        const segments = line.split(EVIDENCE_TOKEN_RE);
        return (
          <p key={lineIdx} className="whitespace-pre-wrap break-words">
            {segments.map((seg, segIdx) => {
              const match = /^\[(E\d+)\]$/.exec(seg);
              if (match) {
                const id = match[1];
                const ref = evidenceRefs[id];
                if (ref) {
                  return (
                    <button
                      key={segIdx}
                      type="button"
                      onClick={() => onSelectEvidence(ref)}
                      title={ref.label}
                      className="mx-0.5 inline-flex items-center gap-0.5 rounded-[3px] border border-[var(--accent)]/50 bg-[var(--bg-canvas)] px-1.5 py-0.5 font-mono-data text-[10px] font-semibold text-[var(--accent)] hover:border-[var(--accent)] cursor-pointer align-baseline"
                    >
                      <span>Evidence {id}</span>
                      <ArrowUpRight className="h-2.5 w-2.5" aria-hidden="true" />
                    </button>
                  );
                }
              }
              return <span key={segIdx}>{seg}</span>;
            })}
          </p>
        );
      })}
    </div>
  );
}

export function AdvisorChatPanel({
  project,
  projectId,
  isSignedIn,
  isMockMode,
  getIdToken,
  pendingPrompt,
  onConsumePendingPrompt,
  onSignIn,
  onGoToSetup,
  onOpenBriefsTab,
  onOpenPageCheckFinding,
  onInspectEvidence,
}: AdvisorChatPanelProps) {
  const localBriefCards = useMemo(() => buildContentBriefCards(project), [project]);

  const [turns, setTurns] = useState<SavedAdvisorTurnDoc[]>([]);
  const [evidenceRefs, setEvidenceRefs] = useState<Record<string, AdvisorEvidenceRef>>({});
  const [fallbackCardsByTurn, setFallbackCardsByTurn] = useState<
    Record<string, ContentBriefCard[]>
  >({});
  const [cachedTurnIds, setCachedTurnIds] = useState<Record<string, boolean>>({});
  const [quota, setQuota] = useState<AdvisorQuotaInfo | null>(null);
  const [globalCeiling, setGlobalCeiling] = useState<GlobalCeilingInfo | null>(null);
  const [modelName, setModelName] = useState<string>('gemini-4-hydrogen');
  const [messageInput, setMessageInput] = useState('');
  const [loading, setLoading] = useState(false);
  const [sending, setSending] = useState(false);
  const [clearing, setClearing] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const inputRef = useRef<HTMLInputElement>(null);

  const canUseAdvisor = isSignedIn && !isMockMode && Boolean(projectId);

  // Pre-fill prompt when launched from a Content Brief or Page Check finding
  useEffect(() => {
    if (pendingPrompt) {
      setMessageInput(pendingPrompt);
      onConsumePendingPrompt();
      window.setTimeout(() => {
        inputRef.current?.focus();
      }, 60);
    }
  }, [pendingPrompt, onConsumePendingPrompt]);

  const loadAdvisorState = useCallback(async () => {
    if (!canUseAdvisor || !projectId) {
      setTurns([]);
      setQuota(null);
      setGlobalCeiling(null);
      return;
    }
    setLoading(true);
    setErrorMsg(null);
    try {
      const token = await getIdToken();
      if (!token) return;
      const res = await fetch(`/api/advisor?projectId=${encodeURIComponent(projectId)}`, {
        method: 'GET',
        headers: { Authorization: `Bearer ${token}` },
      });
      const data = (await res.json().catch(() => ({}))) as {
        model?: string;
        turns?: SavedAdvisorTurnDoc[];
        evidenceRefs?: Record<string, AdvisorEvidenceRef>;
        quota?: AdvisorQuotaInfo;
        globalCeiling?: GlobalCeilingInfo;
        error?: string;
      };
      if (!res.ok) {
        setErrorMsg(data.error ?? 'Could not load Advisor history.');
        return;
      }
      if (data.model) setModelName(data.model);
      setTurns(Array.isArray(data.turns) ? data.turns : []);
      if (data.evidenceRefs) setEvidenceRefs(data.evidenceRefs);
      if (data.quota) setQuota(data.quota);
      if (data.globalCeiling) setGlobalCeiling(data.globalCeiling);
    } catch {
      setErrorMsg('Could not reach the Advisor service.');
    } finally {
      setLoading(false);
    }
  }, [canUseAdvisor, projectId, getIdToken]);

  useEffect(() => {
    void loadAdvisorState();
  }, [loadAdvisorState]);

  const handleOpenEvidenceRef = (ref: AdvisorEvidenceRef) => {
    if (ref.kind === 'page_check' && ref.findingId) {
      onOpenPageCheckFinding(ref.findingId);
      return;
    }
    if (ref.answerIds.length > 0) {
      onInspectEvidence(ref.label, ref.answerIds, `Referenced as [${ref.evidenceId}]`);
    }
  };

  const sendMessage = async (textToSend: string) => {
    if (!canUseAdvisor || !projectId) return;
    const trimmed = textToSend.trim();
    if (!trimmed) return;

    setSending(true);
    setErrorMsg(null);
    try {
      const token = await getIdToken();
      if (!token) {
        setErrorMsg('Please sign in again to message the Advisor.');
        return;
      }
      const res = await fetch('/api/advisor', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ projectId, message: trimmed }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        model?: string;
        cached?: boolean;
        turn?: SavedAdvisorTurnDoc;
        turns?: SavedAdvisorTurnDoc[];
        fallbackCards?: ContentBriefCard[];
        evidenceRefs?: Record<string, AdvisorEvidenceRef>;
        quota?: AdvisorQuotaInfo;
        globalCeiling?: GlobalCeilingInfo;
        error?: string;
      };

      if (!res.ok) {
        setErrorMsg(data.error ?? 'The Advisor could not answer right now.');
        return;
      }

      if (data.model) setModelName(data.model);
      if (Array.isArray(data.turns)) setTurns(data.turns);
      if (data.evidenceRefs) setEvidenceRefs(data.evidenceRefs);
      if (data.quota) setQuota(data.quota);
      if (data.globalCeiling) setGlobalCeiling(data.globalCeiling);
      if (data.turn && data.cached) {
        setCachedTurnIds((prev) => ({ ...prev, [data.turn!.id]: true }));
      }
      if (data.turn && Array.isArray(data.fallbackCards) && data.fallbackCards.length > 0) {
        setFallbackCardsByTurn((prev) => ({
          ...prev,
          [data.turn!.id]: data.fallbackCards!,
        }));
      }
      setMessageInput('');
    } catch {
      setErrorMsg('Network error while contacting the Advisor. Try again.');
    } finally {
      setSending(false);
    }
  };

  const handleClearChat = async () => {
    if (!canUseAdvisor || !projectId) return;
    setClearing(true);
    setErrorMsg(null);
    try {
      const token = await getIdToken();
      if (!token) return;
      const res = await fetch(`/api/advisor?projectId=${encodeURIComponent(projectId)}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${token}` },
      });
      if (!res.ok) {
        setErrorMsg('Could not clear chat history.');
        return;
      }
      setTurns([]);
      setFallbackCardsByTurn({});
      setCachedTurnIds({});
    } catch {
      setErrorMsg('Network error while clearing chat history.');
    } finally {
      setClearing(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Rule-based Content Brief Cards ALWAYS shown first */}
      <MotionSurface className="rounded-[var(--radius-lg)] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="font-display text-sm font-semibold text-[var(--text-primary)]">
              Rule-based Content Briefs (instant, zero AI)
            </h2>
            <p className="text-xs text-[var(--text-muted)]">
              Start with your deterministic briefs below, then ask the Advisor follow-up questions
              grounded strictly on your data.
            </p>
          </div>
          <button
            type="button"
            onClick={onOpenBriefsTab}
            className="text-xs font-medium text-[var(--accent)] hover:underline cursor-pointer"
          >
            View full briefs ({localBriefCards.length})
          </button>
        </div>

        {localBriefCards.length > 0 ? (
          <div className="grid gap-3 md:grid-cols-3">
            {localBriefCards.slice(0, 3).map((card) => (
              <div
                key={card.id}
                className="flex flex-col justify-between rounded-[var(--radius-md)] border border-[var(--border-hairline)] bg-[var(--bg-canvas)] p-3.5 space-y-2.5"
              >
                <div className="space-y-1">
                  <span className="block text-[11px] font-medium text-[var(--accent)]">
                    {card.gapLabel} · {card.recommendedPageLabel}
                  </span>
                  <p className="text-xs font-semibold text-[var(--text-primary)] leading-snug">
                    {card.headline}
                  </p>
                  <p className="text-[11px] text-[var(--text-secondary)] line-clamp-2">
                    &ldquo;{card.targetQuestion}&rdquo;
                  </p>
                </div>
                <div className="flex items-center justify-between gap-2 pt-1 text-[11px]">
                  <button
                    type="button"
                    onClick={() =>
                      onInspectEvidence(
                        card.targetQuestion,
                        card.evidenceAnswerIds,
                        `${card.gapLabel}`
                      )
                    }
                    className="inline-flex items-center gap-1 text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
                  >
                    <FileSearch className="h-3 w-3" aria-hidden="true" />
                    <span>Evidence</span>
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      setMessageInput(
                        `Why am I missing on "${card.targetQuestion}" and what should I draft first?`
                      )
                    }
                    className="font-medium text-[var(--accent)] hover:underline cursor-pointer"
                  >
                    Ask about this
                  </button>
                </div>
              </div>
            ))}
          </div>
        ) : (
          <p className="text-xs text-[var(--text-secondary)]">
            No open content-brief gaps yet. Capture answers in Run or Answers to populate briefs.
          </p>
        )}
      </MotionSurface>

      {/* Advisor Chat Surface */}
      {!canUseAdvisor ? (
        <MotionSurface className="rounded-[var(--radius-lg)] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-6">
          <div className="max-w-xl space-y-3">
            <h3 className="font-display text-base font-semibold text-[var(--text-primary)]">
              {isMockMode
                ? 'Advisor chat requires a signed-in saved project'
                : 'Sign in to ask the grounded Advisor'}
            </h3>
            <p className="text-xs leading-relaxed text-[var(--text-secondary)]">
              The Advisor answers follow-up questions strictly from your saved project&apos;s
              verdicts, gaps, and latest Page Check, with clickable evidence citations and up to{' '}
              {ADVISOR_DAILY_CAP} messages per day.
            </p>
            <div className="pt-1">
              {!isSignedIn ? (
                <button
                  type="button"
                  onClick={onSignIn}
                  className="ui-btn-lift inline-flex min-h-[38px] items-center gap-1.5 rounded-[var(--radius-md)] bg-[var(--accent)] px-4 py-2 text-xs font-semibold text-[var(--accent-ink)] hover:bg-[var(--accent-hover)] cursor-pointer"
                >
                  <LogIn className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Sign in with Google</span>
                </button>
              ) : (
                <button
                  type="button"
                  onClick={onGoToSetup}
                  className="ui-btn-lift inline-flex min-h-[38px] items-center rounded-[var(--radius-md)] bg-[var(--accent)] px-4 py-2 text-xs font-semibold text-[var(--accent-ink)] hover:bg-[var(--accent-hover)] cursor-pointer"
                >
                  Save your project in Setup
                </button>
              )}
            </div>
          </div>
        </MotionSurface>
      ) : (
        <MotionSurface className="rounded-[var(--radius-lg)] border border-[var(--border-hairline)] bg-[var(--bg-surface)] overflow-hidden">
          {/* Chat Header Bar */}
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--border-hairline)] px-5 py-3.5">
            <div className="flex items-center gap-2">
              <Sparkles className="h-4 w-4 text-[var(--accent)]" aria-hidden="true" />
              <h3 className="font-display text-sm font-semibold text-[var(--text-primary)]">
                Advisor (Gemini, grounded on your data)
              </h3>
              <span className="font-mono-data text-[11px] text-[var(--text-muted)]">
                {modelName}
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-3">
              <span className="font-mono-data text-xs text-[var(--text-secondary)]">
                Advisor messages left today:{' '}
                <strong className="text-[var(--text-primary)]">
                  {quota ? quota.remaining : ADVISOR_DAILY_CAP} of{' '}
                  {quota ? quota.cap : ADVISOR_DAILY_CAP}
                </strong>
              </span>

              {turns.length > 0 && (
                <button
                  type="button"
                  disabled={clearing}
                  onClick={() => void handleClearChat()}
                  className="inline-flex items-center gap-1 rounded-[var(--radius-sm)] border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-2.5 py-1 text-[11px] font-medium text-[var(--text-secondary)] hover:border-[var(--signal-absent)] hover:text-[var(--signal-absent)] cursor-pointer disabled:opacity-50"
                >
                  <Trash2 className="h-3 w-3" aria-hidden="true" />
                  <span>{clearing ? 'Clearing…' : 'Clear chat'}</span>
                </button>
              )}
            </div>
          </div>

          {/* Global Daily Ceiling Notice */}
          {globalCeiling?.reached && (
            <div
              role="status"
              className="border-b border-[var(--signal-caution)]/40 bg-[var(--bg-canvas)] px-5 py-2.5 text-xs text-[var(--signal-caution)]"
            >
              The shared daily Gemini Advisor limit has been reached for today (resets at midnight
              US Pacific). New messages will automatically return your verified rule-based Content
              Brief cards.
            </div>
          )}

          {/* Starter Chips */}
          <div className="border-b border-[var(--border-hairline)] bg-[var(--bg-canvas)]/50 px-5 py-3">
            <div className="flex flex-wrap items-center gap-2">
              {STARTER_CHIPS.map((chip) => (
                <button
                  key={chip}
                  type="button"
                  disabled={sending}
                  onClick={() => void sendMessage(chip)}
                  className="rounded-[var(--radius-md)] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 py-1.5 text-xs font-medium text-[var(--text-secondary)] hover:border-[var(--accent)] hover:text-[var(--text-primary)] disabled:opacity-50 cursor-pointer transition-colors"
                >
                  {chip}
                </button>
              ))}
            </div>
          </div>

          {/* Conversation Thread (last 4 turns) */}
          <div className="max-h-[480px] overflow-y-auto px-5 py-5 space-y-5">
            {loading && turns.length === 0 ? (
              <div className="flex items-center gap-2 text-xs text-[var(--text-muted)]">
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                <span>Loading recent Advisor turns…</span>
              </div>
            ) : turns.length === 0 ? (
              <div className="py-6 text-center space-y-1.5">
                <p className="text-xs font-medium text-[var(--text-primary)]">
                  Ask a question about your AI visibility gaps or latest Page Check.
                </p>
                <p className="text-[11px] text-[var(--text-muted)]">
                  The last 4 turns are saved with your project. Every claim links back to your
                  captured answers or page-check findings.
                </p>
              </div>
            ) : (
              turns.map((turn) => {
                const isFallback = turn.source === 'fallback';
                const extraCards = fallbackCardsByTurn[turn.id] ?? [];
                return (
                  <div key={turn.id} className="space-y-3">
                    {/* User Bubble */}
                    <div className="flex justify-end">
                      <div className="max-w-[85%] rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-3.5 py-2.5 text-xs text-[var(--text-primary)]">
                        {turn.userMessage}
                      </div>
                    </div>

                    {/* Assistant Reply */}
                    <div className="rounded-[var(--radius-md)] border border-[var(--border-hairline)] bg-[var(--bg-canvas)]/70 p-4 space-y-3">
                      <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                        <span
                          className={`font-semibold ${
                            isFallback ? 'text-[var(--signal-caution)]' : 'text-[var(--accent)]'
                          }`}
                        >
                          {isFallback
                            ? 'Rule-based fallback'
                            : 'Advisor (Gemini, grounded on your data)'}
                        </span>
                        <span className="font-mono-data text-[var(--text-muted)]">
                          {cachedTurnIds[turn.id] ? '24h cached · ' : ''}
                          {new Date(turn.createdAt).toLocaleTimeString([], {
                            hour: '2-digit',
                            minute: '2-digit',
                          })}
                        </span>
                      </div>

                      <GroundedPlainText
                        text={turn.assistantText}
                        evidenceRefs={evidenceRefs}
                        onSelectEvidence={handleOpenEvidenceRef}
                      />

                      {/* Cited Evidence Quick Links */}
                      {turn.citedEvidenceIds.length > 0 && (
                        <div className="flex flex-wrap items-center gap-1.5 border-t border-[var(--border-hairline)] pt-2.5">
                          <span className="text-[11px] text-[var(--text-muted)]">Cited:</span>
                          {turn.citedEvidenceIds.map((id) => {
                            const ref = evidenceRefs[id];
                            if (!ref) return null;
                            return (
                              <button
                                key={id}
                                type="button"
                                onClick={() => handleOpenEvidenceRef(ref)}
                                className="inline-flex items-center gap-1 rounded-[var(--radius-sm)] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2 py-0.5 text-[11px] font-medium text-[var(--text-secondary)] hover:border-[var(--accent)] hover:text-[var(--text-primary)] cursor-pointer"
                              >
                                <span className="font-mono-data text-[var(--accent)]">[{id}]</span>
                                <span className="max-w-[200px] truncate">{ref.label}</span>
                              </button>
                            );
                          })}
                        </div>
                      )}

                      {/* Inline Rule-Based Cards when Fallback Triggers */}
                      {isFallback && extraCards.length > 0 && (
                        <div className="grid gap-2.5 border-t border-[var(--border-hairline)] pt-3 sm:grid-cols-2">
                          {extraCards.map((card) => (
                            <div
                              key={card.id}
                              className="rounded-[var(--radius-sm)] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-3 space-y-1"
                            >
                              <span className="block text-[11px] font-medium text-[var(--accent)]">
                                {card.gapLabel} · {card.recommendedPageLabel}
                              </span>
                              <p className="text-xs font-medium text-[var(--text-primary)]">
                                {card.headline}
                              </p>
                              <p className="text-[11px] text-[var(--text-muted)]">
                                {card.disclaimer}
                              </p>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  </div>
                );
              })
            )}
          </div>

          {/* Input Composer */}
          <div className="border-t border-[var(--border-hairline)] p-4 space-y-2.5">
            {errorMsg && (
              <div
                role="alert"
                className="flex items-start gap-2 rounded-[var(--radius-md)] border border-[var(--signal-absent)]/50 bg-[var(--bg-canvas)] px-3 py-2 text-xs text-[var(--signal-absent)]"
              >
                <AlertCircle className="h-3.5 w-3.5 shrink-0 mt-0.5" aria-hidden="true" />
                <span>{errorMsg}</span>
              </div>
            )}

            <form
              onSubmit={(e) => {
                e.preventDefault();
                void sendMessage(messageInput);
              }}
              className="flex items-center gap-2.5"
            >
              <label htmlFor="advisor-message-input" className="sr-only">
                Ask the Advisor
              </label>
              <input
                ref={inputRef}
                id="advisor-message-input"
                type="text"
                maxLength={600}
                value={messageInput}
                onChange={(e) => setMessageInput(e.target.value)}
                placeholder="Ask about your gaps, page check, or draft an FAQ…"
                className="flex-1 min-h-[40px] rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-3.5 text-xs text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--accent)] focus:outline-none"
              />
              <button
                type="submit"
                disabled={sending || !messageInput.trim()}
                className="ui-btn-lift inline-flex min-h-[40px] items-center gap-1.5 rounded-[var(--radius-md)] bg-[var(--accent)] px-4 py-2 text-xs font-semibold text-[var(--accent-ink)] hover:bg-[var(--accent-hover)] disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer whitespace-nowrap"
              >
                {sending ? (
                  <>
                    <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                    <span>Thinking…</span>
                  </>
                ) : (
                  <>
                    <Send className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Send</span>
                  </>
                )}
              </button>
            </form>

            <p className="text-[11px] text-[var(--text-muted)]">
              Grounded only on your project&apos;s facts, verdicts, and page check. Identical
              questions within 24 hours are served from cache without using your daily quota.
            </p>
          </div>
        </MotionSurface>
      )}
    </div>
  );
}
