import { useMemo, useState } from 'react';
import { FileCheck2, ListChecks, MessageSquare } from 'lucide-react';
import { buildContentBriefCards } from '../../analysis/contentBriefs.ts';
import type { SightlineProject } from '../../analysis/types.ts';
import { AdvisorChatPanel } from '../components/AdvisorChatPanel.tsx';
import { ContentBriefsPanel } from '../components/ContentBriefsPanel.tsx';
import { PageCheckPanel } from '../components/PageCheckPanel.tsx';

export type ImproveSubTab = 'briefs' | 'page-check' | 'advisor';

interface ImproveViewProps {
  project: SightlineProject;
  projectId: string | null;
  isSignedIn: boolean;
  isMockMode: boolean;
  getIdToken: () => Promise<string | null>;
  onSignIn: () => void;
  onLoadMock: () => void;
  onGoToSetup: () => void;
  onGoToAnswers: () => void;
  onInspectEvidence: (title: string, answerIds: string[], subtitle?: string) => void;
}

export function ImproveView({
  project,
  projectId,
  isSignedIn,
  isMockMode,
  getIdToken,
  onSignIn,
  onLoadMock,
  onGoToSetup,
  onGoToAnswers,
  onInspectEvidence,
}: ImproveViewProps) {
  const [subTab, setSubTab] = useState<ImproveSubTab>('briefs');
  const [pendingAdvisorPrompt, setPendingAdvisorPrompt] = useState<string | null>(null);
  const [highlightedFindingId, setHighlightedFindingId] = useState<string | null>(null);

  const briefCount = useMemo(() => buildContentBriefCards(project).length, [project]);

  const handleLaunchAdvisor = (prompt: string) => {
    setPendingAdvisorPrompt(prompt);
    setSubTab('advisor');
  };

  const handleJumpToPageCheckFinding = (findingId: string) => {
    setHighlightedFindingId(findingId);
    setSubTab('page-check');
  };

  const subTabs: Array<{
    id: ImproveSubTab;
    label: string;
    icon: typeof ListChecks;
    count?: number;
  }> = [
    { id: 'briefs', label: 'Fix Queue & Briefs', icon: ListChecks, count: briefCount },
    { id: 'page-check', label: 'Page Check', icon: FileCheck2 },
    { id: 'advisor', label: 'Advisor', icon: MessageSquare },
  ];

  return (
    <div className="space-y-6">
      {/* Section Header */}
      <div className="flex flex-wrap items-end justify-between gap-4 border-b border-[var(--border-hairline)] pb-5">
        <div className="space-y-1 max-w-2xl">
          <h1 className="font-display text-2xl font-semibold tracking-tight text-[var(--text-primary)]">
            Improve
          </h1>
          <p className="text-sm text-[var(--text-secondary)]">
            Turn observed visibility gaps into rule-based content briefs, audit your live pages
            without AI guesswork, or ask the grounded Advisor follow-up questions.
          </p>
        </div>

        {/* 3-Tab Segmented Switcher */}
        <div
          role="tablist"
          aria-label="Improve tools"
          className="inline-flex items-center rounded-[var(--radius-md)] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-1"
        >
          {subTabs.map((item) => {
            const Icon = item.icon;
            const active = subTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setSubTab(item.id)}
                className={`inline-flex min-h-[34px] items-center gap-1.5 rounded-[var(--radius-sm)] px-3 py-1.5 text-xs font-medium cursor-pointer transition-colors whitespace-nowrap ${
                  active
                    ? 'bg-[var(--accent)] text-[var(--accent-ink)]'
                    : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                }`}
              >
                <Icon className="h-3.5 w-3.5" aria-hidden="true" />
                <span>{item.label}</span>
                {typeof item.count === 'number' && item.count > 0 && (
                  <span
                    className={`font-mono-data text-[11px] ${
                      active ? 'text-[var(--accent-ink)]/85' : 'text-[var(--text-muted)]'
                    }`}
                  >
                    {item.count}
                  </span>
                )}
              </button>
            );
          })}
        </div>
      </div>

      {/* Active Sub-View */}
      {subTab === 'briefs' && (
        <ContentBriefsPanel
          project={project}
          onInspectEvidence={onInspectEvidence}
          onAskAdvisor={handleLaunchAdvisor}
          onGoToSetup={onGoToSetup}
          onGoToAnswers={onGoToAnswers}
          onLoadMock={onLoadMock}
        />
      )}

      {subTab === 'page-check' && (
        <PageCheckPanel
          project={project}
          projectId={projectId}
          isSignedIn={isSignedIn}
          isMockMode={isMockMode}
          getIdToken={getIdToken}
          highlightedFindingId={highlightedFindingId}
          onSignIn={onSignIn}
          onGoToSetup={onGoToSetup}
          onAskAdvisor={handleLaunchAdvisor}
        />
      )}

      {subTab === 'advisor' && (
        <AdvisorChatPanel
          project={project}
          projectId={projectId}
          isSignedIn={isSignedIn}
          isMockMode={isMockMode}
          getIdToken={getIdToken}
          pendingPrompt={pendingAdvisorPrompt}
          onConsumePendingPrompt={() => setPendingAdvisorPrompt(null)}
          onSignIn={onSignIn}
          onGoToSetup={onGoToSetup}
          onOpenBriefsTab={() => setSubTab('briefs')}
          onOpenPageCheckFinding={handleJumpToPageCheckFinding}
          onInspectEvidence={onInspectEvidence}
        />
      )}
    </div>
  );
}
