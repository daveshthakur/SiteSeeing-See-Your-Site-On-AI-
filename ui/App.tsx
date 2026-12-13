import { useEffect, useMemo, useRef, useState } from 'react';
import { createMockProject } from '../analysis/mockProject.ts';
import {
  addPastedAnswer,
  createEmptyProject,
  deletePastedAnswer,
  parseProjectJson,
  serializeProjectJson,
} from '../analysis/project.ts';
import type {
  PastedEngineLabel,
  PromptItem,
  SightlineProject,
} from '../analysis/types.ts';
import { ErrorBoundary } from './components/ErrorBoundary.tsx';
import { PageTransition } from './components/MotionPrimitives.tsx';
import { PrivacyAccountModal } from './components/PrivacyAccountModal.tsx';
import { ProjectEvidenceDrawer } from './components/ProjectEvidenceDrawer.tsx';
import {
  ProjectListDrawer,
  type ProjectSummaryItem,
} from './components/ProjectListDrawer.tsx';
import { SignInModal } from './components/SignInModal.tsx';
import { ToastProvider, useToast } from './components/ToastProvider.tsx';
import { formatFriendlyFirebaseError } from './firebase/client.ts';
import { FirebaseProvider, useFirebaseAuth } from './firebase/FirebaseProvider.tsx';
import {
  assembleSightlineProject,
  createAnswerDoc,
  createEmptyProjectDoc,
  createProjectFromSightlineProject,
  deleteAnswerDoc,
  deleteProjectCascade,
  duplicateProjectDoc,
  renameProjectDoc,
  saveAskLiveAnswersToProject,
  saveProjectSetupDoc,
  subscribeUserWorkspace,
  type FirestoreAnswerDoc,
  type FirestoreProjectDoc,
  type FirestorePromptDoc,
} from './firebase/repository.ts';
import { AboutPage } from './about/AboutPage.tsx';
import { LandingPage } from './landing/LandingPage.tsx';
import { TopBar, type NavTab } from './layout/TopBar.tsx';
import { WorkspaceShell } from './layout/WorkspaceShell.tsx';
import { useHashRoute } from './router/useHashRoute.ts';
import { MotionProvider } from './theme/MotionProvider.tsx';
import { ThemeProvider } from './theme/ThemeProvider.tsx';
import { AnswersView } from './views/AnswersView.tsx';
import { ClientReportsView } from './views/ClientReportsView.tsx';
import { DashboardView } from './views/DashboardView.tsx';
import { ImproveView } from './views/ImproveView.tsx';
import { MethodologyView } from './views/MethodologyView.tsx';
import { RunView } from './views/RunView.tsx';
import { SetupView } from './views/SetupView.tsx';
import { SharedReportView } from './views/SharedReportView.tsx';
import { SignInPage } from './views/SignInPage.tsx';

const ACTIVE_PROJECT_STORAGE_KEY = 'sightline_active_project_id';

function slugify(value: string): string {
  return (
    value
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '') || 'project'
  );
}

function downloadJson(filename: string, content: string) {
  const blob = new Blob([content], { type: 'application/json;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  anchor.click();
  URL.revokeObjectURL(url);
}

function hasGuestData(project: SightlineProject): boolean {
  return Boolean(
    project.brand.name.trim() ||
      project.brand.domain.trim() ||
      project.brand.keyFacts.length > 0 ||
      project.prompts.length > 0 ||
      project.answers.length > 0
  );
}

function readStoredActiveProjectId(): string | null {
  try {
    return window.localStorage.getItem(ACTIVE_PROJECT_STORAGE_KEY);
  } catch {
    return null;
  }
}

function writeStoredActiveProjectId(id: string | null) {
  try {
    if (id) {
      window.localStorage.setItem(ACTIVE_PROJECT_STORAGE_KEY, id);
    } else {
      window.localStorage.removeItem(ACTIVE_PROJECT_STORAGE_KEY);
    }
  } catch {
    // Ignore storage unavailability
  }
}

interface EvidenceDrawerState {
  open: boolean;
  title: string;
  subtitle?: string;
  answerIds: string[];
}

interface SightlineWorkspaceProps {
  autoMock: boolean;
  initialTab: string | null;
  signInModalOpen: boolean;
  onOpenSignIn: () => void;
  onGoToLanding: () => void;
  onGoToAbout: () => void;
}

const VALID_TABS: readonly NavTab[] = [
  'dashboard',
  'setup',
  'run',
  'answers',
  'improve',
  'reports',
  'methodology',
];

function SightlineWorkspace({
  autoMock,
  initialTab,
  signInModalOpen,
  onOpenSignIn,
  onGoToLanding,
  onGoToAbout,
}: SightlineWorkspaceProps) {
  const {
    user,
    authReady,
    authBusy,
    authError,
    isOffline,
    clearAuthError,
    signOutAccount,
  } = useFirebaseAuth();

  const { notify } = useToast();
  const [activeTab, setActiveTab] = useState<NavTab>(() => {
    if (initialTab && (VALID_TABS as readonly string[]).includes(initialTab)) {
      return initialTab as NavTab;
    }
    return 'dashboard';
  });
  const [guestProject, setGuestProject] = useState<SightlineProject>(() => createEmptyProject());
  const [mockProject, setMockProject] = useState<SightlineProject | null>(() =>
    autoMock ? createMockProject() : null
  );

  // Sync route flags when navigating into /app?mock=1 or /app?tab=...
  useEffect(() => {
    if (autoMock) {
      setMockProject((prev) => prev ?? createMockProject());
      setActiveTab('dashboard');
    }
  }, [autoMock]);

  useEffect(() => {
    if (initialTab && (VALID_TABS as readonly string[]).includes(initialTab)) {
      setActiveTab(initialTab as NavTab);
    }
  }, [initialTab]);

  // Firestore real-time state (active only when signed in)
  const [fsProjects, setFsProjects] = useState<FirestoreProjectDoc[]>([]);
  const [fsPrompts, setFsPrompts] = useState<FirestorePromptDoc[]>([]);
  const [fsAnswers, setFsAnswers] = useState<FirestoreAnswerDoc[]>([]);
  const [fsLoaded, setFsLoaded] = useState(false);
  const [activeProjectId, setActiveProjectId] = useState<string | null>(() =>
    readStoredActiveProjectId()
  );

  const [projectDrawerOpen, setProjectDrawerOpen] = useState(false);
  const [privacyModalOpen, setPrivacyModalOpen] = useState(false);
  const [busyProjectId, setBusyProjectId] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [banner, setBanner] = useState<{ tone: 'success' | 'error'; message: string } | null>(
    null
  );
  const [evidenceState, setEvidenceState] = useState<EvidenceDrawerState>({
    open: false,
    title: '',
    answerIds: [],
  });

  // Track guest state in a ref so the sign-in migration effect sees the latest guest project
  const guestProjectRef = useRef(guestProject);
  guestProjectRef.current = guestProject;
  const migratedForUidRef = useRef<string | null>(null);

  const isMockMode = mockProject !== null;
  const isSignedIn = Boolean(user);

  // Surface background auth errors (when Sign-In modal is not actively displaying them inline)
  useEffect(() => {
    if (authError && !signInModalOpen) {
      setBanner({ tone: 'error', message: authError });
      notify({ tone: 'error', title: 'Sign-in issue', message: authError });
      clearAuthError();
    }
  }, [authError, signInModalOpen, clearAuthError, notify]);

  // Attach Firestore listeners strictly after authReady && user !== null
  useEffect(() => {
    if (!authReady) return;

    if (!user) {
      setFsProjects([]);
      setFsPrompts([]);
      setFsAnswers([]);
      setFsLoaded(false);
      migratedForUidRef.current = null;
      return;
    }

    setFsLoaded(false);
    const unsubscribe = subscribeUserWorkspace(user.uid, {
      onProjects: (projects) => {
        setFsProjects(projects);
        setFsLoaded(true);
      },
      onPrompts: setFsPrompts,
      onAnswers: setFsAnswers,
      onError: (friendlyMessage) => {
        setFsLoaded(true);
        setBanner({ tone: 'error', message: friendlyMessage });
      },
    });

    return () => unsubscribe();
  }, [authReady, user]);

  // Automatically migrate non-empty guest project into the user's account upon sign-in
  useEffect(() => {
    if (!authReady || !user) return;
    if (migratedForUidRef.current === user.uid) return;
    migratedForUidRef.current = user.uid;

    const candidate = guestProjectRef.current;
    if (!hasGuestData(candidate)) return;

    setIsLoading(true);
    const projectTitle = candidate.brand.name.trim() || 'Migrated Guest Project';
    void createProjectFromSightlineProject(user.uid, candidate, projectTitle, 'guest_migration')
      .then((newProjectId) => {
        setActiveProjectId(newProjectId);
        writeStoredActiveProjectId(newProjectId);
        setGuestProject(createEmptyProject());
        setMockProject(null);
        setBanner({
          tone: 'success',
          message: `Signed in as ${user.email ?? 'Google user'}. Migrated your guest project "${projectTitle}" (${candidate.prompts.length} prompts, ${candidate.answers.length} answers) into your account.`,
        });
      })
      .catch((error) => {
        setBanner({
          tone: 'error',
          message: `Signed in, but could not migrate your guest project: ${formatFriendlyFirebaseError(error)}`,
        });
      })
      .finally(() => {
        setIsLoading(false);
      });
  }, [authReady, user]);

  // Keep activeProjectId pointed to a valid project owned by the signed-in user
  useEffect(() => {
    if (!isSignedIn || !fsLoaded) return;
    if (fsProjects.length === 0) {
      setActiveProjectId(null);
      writeStoredActiveProjectId(null);
      return;
    }
    const stillExists = activeProjectId && fsProjects.some((p) => p.id === activeProjectId);
    if (!stillExists) {
      const nextId = fsProjects[0].id;
      setActiveProjectId(nextId);
      writeStoredActiveProjectId(nextId);
    }
  }, [isSignedIn, fsLoaded, fsProjects, activeProjectId]);

  const activeFsProjectDoc = useMemo(() => {
    if (!isSignedIn || !activeProjectId) return null;
    return fsProjects.find((p) => p.id === activeProjectId) ?? null;
  }, [isSignedIn, activeProjectId, fsProjects]);

  const activeFsPrompts = useMemo(() => {
    if (!activeFsProjectDoc) return [];
    return fsPrompts.filter((p) => p.projectId === activeFsProjectDoc.id);
  }, [activeFsProjectDoc, fsPrompts]);

  const activeFsAnswers = useMemo(() => {
    if (!activeFsProjectDoc) return [];
    return fsAnswers.filter((a) => a.projectId === activeFsProjectDoc.id);
  }, [activeFsProjectDoc, fsAnswers]);

  const activeProject: SightlineProject = useMemo(() => {
    if (mockProject) return mockProject;
    if (isSignedIn) {
      if (activeFsProjectDoc) {
        return assembleSightlineProject(activeFsProjectDoc, activeFsPrompts, activeFsAnswers);
      }
      return createEmptyProject();
    }
    return guestProject;
  }, [mockProject, isSignedIn, activeFsProjectDoc, activeFsPrompts, activeFsAnswers, guestProject]);

  const projectSummaries: ProjectSummaryItem[] = useMemo(() => {
    const promptCounts = new Map<string, number>();
    for (const p of fsPrompts) {
      promptCounts.set(p.projectId, (promptCounts.get(p.projectId) ?? 0) + 1);
    }
    const answerCounts = new Map<string, number>();
    for (const a of fsAnswers) {
      answerCounts.set(a.projectId, (answerCounts.get(a.projectId) ?? 0) + 1);
    }
    return fsProjects.map((docItem) => ({
      doc: docItem,
      promptCount: promptCounts.get(docItem.id) ?? 0,
      answerCount: answerCounts.get(docItem.id) ?? 0,
    }));
  }, [fsProjects, fsPrompts, fsAnswers]);

  const canExport = Boolean(activeProject.brand.name && activeProject.prompts.length > 0);
  const workspaceLoading = isLoading || (isSignedIn && !fsLoaded);

  const drawerAnswers = useMemo(() => {
    if (!evidenceState.open) return [];
    const idSet = new Set(evidenceState.answerIds);
    return activeProject.answers.filter((a) => idSet.has(a.id));
  }, [evidenceState, activeProject.answers]);

  // ---------------------------------------------------------------------------
  // Handlers: Auth & Project List CRUD
  // ---------------------------------------------------------------------------

  const handleSignIn = () => {
    setBanner(null);
    onOpenSignIn();
  };

  const handleSignOut = async () => {
    setBanner(null);
    setEvidenceState({ open: false, title: '', answerIds: [] });
    setProjectDrawerOpen(false);
    await signOutAccount();
    setBanner({
      tone: 'success',
      message: 'Signed out. You are now in Guest mode — sign in again anytime to access your saved projects.',
    });
  };

  const handleSelectProject = (projectId: string) => {
    setMockProject(null);
    setActiveProjectId(projectId);
    writeStoredActiveProjectId(projectId);
    setEvidenceState({ open: false, title: '', answerIds: [] });
  };

  const handleCreateProject = async (name: string) => {
    if (!user) return;
    setBanner(null);
    try {
      const newId = await createEmptyProjectDoc(user.uid, name);
      setMockProject(null);
      setActiveProjectId(newId);
      writeStoredActiveProjectId(newId);
      setActiveTab('setup');
      setProjectDrawerOpen(false);
      setBanner({ tone: 'success', message: `Created project "${name}".` });
    } catch (error) {
      const msg = formatFriendlyFirebaseError(error);
      setBanner({ tone: 'error', message: msg });
      throw new Error(msg);
    }
  };

  const handleRenameProject = async (projectId: string, nextName: string) => {
    setBusyProjectId(projectId);
    setBanner(null);
    try {
      await renameProjectDoc(projectId, nextName);
      setBanner({ tone: 'success', message: `Renamed project to "${nextName}".` });
    } catch (error) {
      const msg = formatFriendlyFirebaseError(error);
      setBanner({ tone: 'error', message: msg });
      throw new Error(msg);
    } finally {
      setBusyProjectId(null);
    }
  };

  const handleDuplicateProject = async (projectId: string) => {
    if (!user) return;
    const sourceDoc = fsProjects.find((p) => p.id === projectId);
    if (!sourceDoc) return;

    setBusyProjectId(projectId);
    setBanner(null);
    try {
      const sourcePrompts = fsPrompts.filter((p) => p.projectId === projectId);
      const sourceAnswers = fsAnswers.filter((a) => a.projectId === projectId);
      const copyId = await duplicateProjectDoc(user.uid, sourceDoc, sourcePrompts, sourceAnswers);
      setMockProject(null);
      setActiveProjectId(copyId);
      writeStoredActiveProjectId(copyId);
      setBanner({
        tone: 'success',
        message: `Duplicated "${sourceDoc.name}" with ${sourcePrompts.length} prompts and ${sourceAnswers.length} answers.`,
      });
    } catch (error) {
      setBanner({ tone: 'error', message: formatFriendlyFirebaseError(error) });
    } finally {
      setBusyProjectId(null);
    }
  };

  const handleDeleteProject = async (projectId: string) => {
    const targetDoc = fsProjects.find((p) => p.id === projectId);
    if (!targetDoc) return;

    setBusyProjectId(projectId);
    setBanner(null);
    try {
      const targetPrompts = fsPrompts.filter((p) => p.projectId === projectId);
      const targetAnswers = fsAnswers.filter((a) => a.projectId === projectId);
      await deleteProjectCascade(projectId, targetPrompts, targetAnswers);
      setEvidenceState({ open: false, title: '', answerIds: [] });
      setBanner({ tone: 'success', message: `Deleted project "${targetDoc.name}".` });
    } catch (error) {
      setBanner({ tone: 'error', message: formatFriendlyFirebaseError(error) });
    } finally {
      setBusyProjectId(null);
    }
  };

  // ---------------------------------------------------------------------------
  // Handlers: Setup, Answers, Mock Mode, JSON Export/Import
  // ---------------------------------------------------------------------------

  const handleSaveSetup = async (brand: SightlineProject['brand'], prompts: PromptItem[]) => {
    setBanner(null);
    setMockProject(null);

    if (!user) {
      const promptById = new Map(prompts.map((p) => [p.id, p]));
      setGuestProject((prev) => ({
        ...prev,
        updatedAt: new Date().toISOString(),
        brand,
        prompts,
        answers: prev.answers
          .filter((a) => promptById.has(a.promptId))
          .map((a) => ({
            ...a,
            promptText: promptById.get(a.promptId)?.text ?? a.promptText,
          })),
      }));
      notify({
        tone: 'success',
        title: 'Setup saved',
        message: `Saved "${brand.name}" in guest mode (in memory).`,
      });
      return;
    }

    try {
      if (!activeFsProjectDoc) {
        const createdId = await createProjectFromSightlineProject(
          user.uid,
          {
            schemaVersion: 1,
            updatedAt: new Date().toISOString(),
            brand,
            prompts,
            answers: [],
          },
          brand.name || 'Untitled project',
          'setup_create'
        );
        setActiveProjectId(createdId);
        writeStoredActiveProjectId(createdId);
      } else {
        await saveProjectSetupDoc({
          uid: user.uid,
          projectDoc: activeFsProjectDoc,
          brand,
          nextPrompts: prompts,
          existingPrompts: activeFsPrompts,
          existingAnswers: activeFsAnswers,
        });
      }
      notify({
        tone: 'success',
        title: 'Project saved',
        message: `Saved "${brand.name}" with ${prompts.length} ${prompts.length === 1 ? 'prompt' : 'prompts'}.`,
      });
    } catch (error) {
      const msg = formatFriendlyFirebaseError(error);
      setBanner({ tone: 'error', message: msg });
      notify({ tone: 'error', title: 'Save failed', message: msg });
      throw new Error(msg);
    }
  };

  const handleAddAnswer = async (input: {
    promptId: string;
    engineLabel: PastedEngineLabel;
    text: string;
    note?: string;
  }) => {
    setBanner(null);

    if (mockProject) {
      setMockProject((prev) => (prev ? addPastedAnswer(prev, input).project : prev));
      return;
    }

    if (!user || !activeFsProjectDoc) {
      setGuestProject((prev) => addPastedAnswer(prev, input).project);
      return;
    }

    const prompt = activeFsPrompts.find((p) => p.id === input.promptId);
    if (!prompt) {
      throw new Error('Selected prompt does not exist in this project.');
    }

    const maxSample = activeFsAnswers
      .filter((a) => a.promptId === input.promptId && a.engine === input.engineLabel)
      .reduce((max, a) => Math.max(max, a.sampleNumber), 0);

    try {
      await createAnswerDoc({
        uid: user.uid,
        projectId: activeFsProjectDoc.id,
        promptId: prompt.id,
        promptText: prompt.text,
        engineLabel: input.engineLabel,
        sampleNumber: maxSample + 1,
        text: input.text,
        note: input.note,
      });
    } catch (error) {
      const msg = formatFriendlyFirebaseError(error);
      setBanner({ tone: 'error', message: msg });
      throw new Error(msg);
    }
  };

  const handleDeleteAnswer = async (answerId: string) => {
    setBanner(null);

    if (mockProject) {
      setMockProject((prev) => (prev ? deletePastedAnswer(prev, answerId) : prev));
      return;
    }

    if (!user) {
      setGuestProject((prev) => deletePastedAnswer(prev, answerId));
      return;
    }

    try {
      await deleteAnswerDoc(answerId);
    } catch (error) {
      setBanner({ tone: 'error', message: formatFriendlyFirebaseError(error) });
    }
  };

  const handleLoadMock = () => {
    setIsLoading(true);
    setBanner(null);
    setTimeout(() => {
      const mock = createMockProject();
      setMockProject(mock);
      setActiveTab('dashboard');
      setIsLoading(false);
      setBanner({
        tone: 'success',
        message: `Loaded Mock Mode demo ("${mock.brand.name}" — ${mock.brand.competitors.length} competitors, ${mock.prompts.length} prompts, ${mock.answers.length} pasted answers). Mock data stays local and is not written to your account.`,
      });
      notify({
        tone: 'info',
        title: 'Mock mode active',
        message: `Loaded ${mock.brand.name} demo (${mock.answers.length} answers).`,
      });
    }, 120);
  };

  const handleClearMock = () => {
    setMockProject(null);
    setEvidenceState({ open: false, title: '', answerIds: [] });
    setActiveTab('dashboard');
    setBanner({
      tone: 'success',
      message: isSignedIn
        ? 'Exited Mock Mode and returned to your saved Firestore workspace.'
        : 'Cleared mock demo data. Workspace is ready for your own project.',
    });
  };

  const handleExportJson = () => {
    if (!canExport) {
      const msg = 'Save your brand and at least one prompt in Setup before exporting JSON.';
      setBanner({ tone: 'error', message: msg });
      notify({ tone: 'warning', title: 'Nothing to export', message: msg });
      return;
    }
    const json = serializeProjectJson(activeProject);
    const filename = `siteseeing-${slugify(activeProject.brand.name)}.json`;
    downloadJson(filename, json);
    setBanner({
      tone: 'success',
      message: `Exported ${filename} (${activeProject.prompts.length} prompts, ${activeProject.answers.length} pasted answers).`,
    });
    notify({
      tone: 'success',
      title: 'Exported JSON',
      message: filename,
    });
  };

  const handleImportFile = async (file: File) => {
    setBanner(null);
    setIsLoading(true);
    try {
      const rawText = await file.text();
      const imported = parseProjectJson(rawText);
      setMockProject(null);

      if (user) {
        const newId = await createProjectFromSightlineProject(
          user.uid,
          imported,
          imported.brand.name || 'Imported project',
          'json_import'
        );
        setActiveProjectId(newId);
        writeStoredActiveProjectId(newId);
        setBanner({
          tone: 'success',
          message: `Imported "${imported.brand.name}" into your saved Firestore projects (${imported.prompts.length} prompts, ${imported.answers.length} answers).`,
        });
      } else {
        setGuestProject(imported);
        setBanner({
          tone: 'success',
          message: `Imported "${imported.brand.name}" into Guest mode (${imported.prompts.length} prompts, ${imported.answers.length} answers). Sign in to save it to your account.`,
        });
      }
    } catch (err) {
      setBanner({
        tone: 'error',
        message: formatFriendlyFirebaseError(err),
      });
    } finally {
      setIsLoading(false);
    }
  };

  const handleInspectEvidence = (title: string, answerIds: string[], subtitle?: string) => {
    setEvidenceState({ open: true, title, subtitle, answerIds });
  };

  const handleSaveAskLiveToProject = async (payload: {
    question: string;
    batchId: string;
    samples: Array<{
      sampleNumber: number;
      mode: 'live_web' | 'model_memory';
      model?: string;
      text: string;
      urls?: string[];
      fallbackReason?: string;
    }>;
  }): Promise<{ createdPrompt: boolean; savedCount: number }> => {
    if (!user || !activeFsProjectDoc) {
      throw new Error('Sign in and select a saved project before saving Ask-it-live answers.');
    }
    const res = await saveAskLiveAnswersToProject({
      uid: user.uid,
      projectId: activeFsProjectDoc.id,
      question: payload.question,
      existingPrompts: activeFsPrompts,
      existingAnswers: activeFsAnswers,
      batchId: payload.batchId,
      samples: payload.samples,
    });
    return { createdPrompt: res.createdPrompt, savedCount: res.savedAnswerIds.length };
  };

  return (
    <div className="min-h-screen bg-[var(--bg-canvas)] text-[var(--text-primary)]">
      <TopBar
        activeTab={activeTab}
        onSelectTab={setActiveTab}
        onGoToLanding={onGoToLanding}
        onExportJson={handleExportJson}
        onImportFile={handleImportFile}
        canExport={canExport}
        isMockMode={isMockMode}
        onLoadMock={handleLoadMock}
        onClearMock={handleClearMock}
        userEmail={user?.email ?? null}
        userDisplayName={user?.displayName ?? null}
        userPhotoURL={user?.photoURL ?? null}
        authReady={authReady}
        authBusy={authBusy}
        onSignIn={handleSignIn}
        onSignOut={() => void handleSignOut()}
        onOpenPrivacy={() => setPrivacyModalOpen(true)}
        onGoToAbout={onGoToAbout}
      />

      <WorkspaceShell
        project={activeProject}
        activeTab={activeTab}
        activeProjectName={activeFsProjectDoc?.name ?? null}
        savedProjectCount={fsProjects.length}
        hasEnteredGuestData={hasGuestData(guestProject)}
        isSignedIn={isSignedIn}
        authReady={authReady}
        authBusy={authBusy}
        isOffline={isOffline}
        isMockMode={isMockMode}
        showStaticGrid={activeTab !== 'dashboard'}
        onSelectTab={setActiveTab}
        onSignIn={handleSignIn}
        onOpenProjects={() => setProjectDrawerOpen(true)}
        banner={banner}
        onDismissBanner={() => setBanner(null)}
      >
        <PageTransition pageKey={activeTab}>
          {activeTab === 'setup' && (
            <SetupView
              key={activeFsProjectDoc?.id ?? (isMockMode ? 'mock' : 'guest')}
              project={activeProject}
              isSignedIn={isSignedIn && !isMockMode}
              getIdToken={async () => (user ? user.getIdToken() : null)}
              onSaveSetup={handleSaveSetup}
              onGoToAnswers={() => setActiveTab('answers')}
              onExportJson={handleExportJson}
            />
          )}

          {activeTab === 'run' && (
            <RunView
              key={activeFsProjectDoc?.id ?? (isMockMode ? 'mock' : 'guest')}
              project={activeProject}
              projectId={activeFsProjectDoc?.id ?? null}
              isSignedIn={isSignedIn}
              isMockMode={isMockMode}
              getIdToken={async () => (user ? user.getIdToken() : null)}
              onSignIn={handleSignIn}
              onGoToSetup={() => setActiveTab('setup')}
              onGoToAnswers={() => setActiveTab('answers')}
              onGoToDashboard={() => setActiveTab('dashboard')}
              onInspectEvidence={handleInspectEvidence}
              onSaveAskLiveToProject={handleSaveAskLiveToProject}
            />
          )}

          {activeTab === 'answers' && (
            <AnswersView
              key={activeFsProjectDoc?.id ?? (isMockMode ? 'mock' : 'guest')}
              project={activeProject}
              onAddAnswer={handleAddAnswer}
              onDeleteAnswer={handleDeleteAnswer}
              onGoToSetup={() => setActiveTab('setup')}
              onGoToRun={() => setActiveTab('run')}
            />
          )}

          {activeTab === 'dashboard' && (
            <DashboardView
              project={activeProject}
              isLoading={workspaceLoading}
              isMockMode={isMockMode}
              onGoToSetup={() => setActiveTab('setup')}
              onGoToRun={() => setActiveTab('run')}
              onGoToAnswers={() => setActiveTab('answers')}
              onGoToMethodology={() => setActiveTab('methodology')}
              onLoadMock={handleLoadMock}
              onInspectEvidence={handleInspectEvidence}
            />
          )}

          {activeTab === 'improve' && (
            <ImproveView
              key={activeFsProjectDoc?.id ?? (isMockMode ? 'mock' : 'guest')}
              project={activeProject}
              projectId={activeFsProjectDoc?.id ?? null}
              isSignedIn={isSignedIn}
              isMockMode={isMockMode}
              getIdToken={async () => (user ? user.getIdToken() : null)}
              onSignIn={handleSignIn}
              onLoadMock={handleLoadMock}
              onGoToSetup={() => setActiveTab('setup')}
              onGoToAnswers={() => setActiveTab('answers')}
              onInspectEvidence={handleInspectEvidence}
            />
          )}

          {activeTab === 'reports' && (
            <ClientReportsView
              project={activeProject}
              projectId={activeFsProjectDoc?.id ?? null}
              isSignedIn={isSignedIn}
              isMockMode={isMockMode}
              getIdToken={async () => (user ? user.getIdToken() : null)}
              onSignIn={handleSignIn}
              onExportJson={handleExportJson}
              onLoadMock={handleLoadMock}
              onGoToSetup={() => setActiveTab('setup')}
            />
          )}

          {activeTab === 'methodology' && (
            <MethodologyView onBackToDashboard={() => setActiveTab('dashboard')} />
          )}
        </PageTransition>
      </WorkspaceShell>

      <ProjectEvidenceDrawer
        open={evidenceState.open}
        title={evidenceState.title}
        subtitle={evidenceState.subtitle}
        answers={drawerAnswers}
        project={activeProject}
        onClose={() => setEvidenceState((prev) => ({ ...prev, open: false }))}
      />

      <ProjectListDrawer
        open={projectDrawerOpen}
        isSignedIn={isSignedIn}
        activeProjectId={activeProjectId}
        projects={projectSummaries}
        busyProjectId={busyProjectId}
        onClose={() => setProjectDrawerOpen(false)}
        onSignIn={handleSignIn}
        onSelectProject={handleSelectProject}
        onCreateProject={handleCreateProject}
        onRenameProject={handleRenameProject}
        onDuplicateProject={handleDuplicateProject}
        onDeleteProject={handleDeleteProject}
      />

      <PrivacyAccountModal
        open={privacyModalOpen}
        onClose={() => setPrivacyModalOpen(false)}
        isSignedIn={isSignedIn}
        userEmail={user?.email ?? null}
        getIdToken={async () => (user ? user.getIdToken() : null)}
        onAccountDataDeleted={async () => {
          setFsProjects([]);
          setFsPrompts([]);
          setFsAnswers([]);
          setActiveProjectId(null);
          writeStoredActiveProjectId(null);
          setGuestProject(createEmptyProject());
          setMockProject(null);
          await signOutAccount();
          setBanner({
            tone: 'success',
            message: 'All of your account data has been permanently deleted and you have been signed out.',
          });
        }}
        onClearLocalGuestData={() => {
          setGuestProject(createEmptyProject());
          setMockProject(null);
          writeStoredActiveProjectId(null);
        }}
      />
    </div>
  );
}

function SiteSeeingAppRouter() {
  const {
    route,
    autoMock,
    tab,
    reportToken,
    navigateToLanding,
    navigateToAbout,
    navigateToApp,
  } = useHashRoute();
  const {
    user,
    authReady,
    authBusy,
    authError,
    authErrorCode,
    clearAuthError,
    signInWithGoogle,
    signOutAccount,
  } = useFirebaseAuth();

  const [signInModalOpen, setSignInModalOpen] = useState(false);
  const [signInSucceeded, setSignInSucceeded] = useState(false);
  const successTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (successTimerRef.current !== null) {
        window.clearTimeout(successTimerRef.current);
      }
    };
  }, []);

  // If already signed in and landing directly on #/signin, move straight to Overview
  useEffect(() => {
    if (route === 'signin' && authReady && user && !signInSucceeded) {
      navigateToApp({ tab: 'dashboard' });
    }
  }, [route, authReady, user, signInSucceeded, navigateToApp]);

  const openSignInModal = () => {
    clearAuthError();
    setSignInSucceeded(false);
    setSignInModalOpen(true);
  };

  const closeSignInModal = () => {
    setSignInModalOpen(false);
    setSignInSucceeded(false);
    clearAuthError();
  };

  const handleContinueWithGoogle = async () => {
    clearAuthError();
    const signedInUser = await signInWithGoogle();
    if (signedInUser) {
      setSignInSucceeded(true);
      if (successTimerRef.current !== null) {
        window.clearTimeout(successTimerRef.current);
      }
      successTimerRef.current = window.setTimeout(() => {
        setSignInModalOpen(false);
        setSignInSucceeded(false);
        navigateToApp({ tab: 'dashboard' });
        successTimerRef.current = null;
      }, 420);
    }
  };

  const handleTryDemoFromSignIn = () => {
    setSignInModalOpen(false);
    setSignInSucceeded(false);
    clearAuthError();
    navigateToApp({ mock: true });
  };

  return (
    <>
      {route === 'report' && reportToken ? (
        <SharedReportView token={reportToken} onGoToLanding={navigateToLanding} />
      ) : route === 'signin' ? (
        <SignInPage
          busy={authBusy}
          succeeded={signInSucceeded}
          errorMessage={authError}
          errorCode={authErrorCode}
          onContinueWithGoogle={() => void handleContinueWithGoogle()}
          onTryDemo={handleTryDemoFromSignIn}
          onBackToLanding={navigateToLanding}
        />
      ) : route === 'about' ? (
        <AboutPage
          onGoToLanding={navigateToLanding}
          onOpenApp={navigateToApp}
          onOpenSignIn={openSignInModal}
          userEmail={user?.email ?? null}
          userDisplayName={user?.displayName ?? null}
          userPhotoURL={user?.photoURL ?? null}
          authReady={authReady}
          authBusy={authBusy}
          onSignOut={() => void signOutAccount()}
        />
      ) : route === 'landing' ? (
        <LandingPage
          onOpenApp={() => navigateToApp()}
          onTrySampleData={() => navigateToApp({ mock: true })}
          onOpenSignIn={openSignInModal}
          onGoToAbout={navigateToAbout}
          userEmail={user?.email ?? null}
          userDisplayName={user?.displayName ?? null}
          userPhotoURL={user?.photoURL ?? null}
          authReady={authReady}
          authBusy={authBusy}
          onSignOut={() => void signOutAccount()}
        />
      ) : (
        <SightlineWorkspace
          autoMock={autoMock}
          initialTab={tab}
          signInModalOpen={signInModalOpen}
          onOpenSignIn={openSignInModal}
          onGoToLanding={navigateToLanding}
          onGoToAbout={navigateToAbout}
        />
      )}

      <SignInModal
        open={signInModalOpen && route !== 'signin'}
        busy={authBusy}
        succeeded={signInSucceeded}
        errorMessage={authError}
        errorCode={authErrorCode}
        onContinueWithGoogle={() => void handleContinueWithGoogle()}
        onTryDemo={handleTryDemoFromSignIn}
        onClose={closeSignInModal}
      />
    </>
  );
}

export default function App() {
  return (
    <ThemeProvider>
      <MotionProvider>
        <ToastProvider>
          <FirebaseProvider>
            <ErrorBoundary>
              <SiteSeeingAppRouter />
            </ErrorBoundary>
          </FirebaseProvider>
        </ToastProvider>
      </MotionProvider>
    </ThemeProvider>
  );
}
