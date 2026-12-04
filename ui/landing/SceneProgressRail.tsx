import type { StorySceneMeta } from './storyData.ts';

interface SceneProgressRailProps {
  scenes: StorySceneMeta[];
  activeIndex: number;
  visible: boolean;
  onJumpToScene: (sceneId: string) => void;
}

/**
 * Slim fixed scroll progress rail on the right edge (desktop xl+ only).
 * Shows the 7 story scene dots and names, highlighting the active beat and allowing direct jumps.
 */
export function SceneProgressRail({
  scenes,
  activeIndex,
  visible,
  onJumpToScene,
}: SceneProgressRailProps) {
  return (
    <nav
      aria-label="Story progress"
      className={`fixed top-1/2 right-4 z-30 hidden -translate-y-1/2 transition-opacity duration-200 xl:block ${
        visible ? 'opacity-100 pointer-events-auto' : 'opacity-0 pointer-events-none'
      }`}
    >
      <div className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)]/85 px-2.5 py-3 shadow-md backdrop-blur-md">
        <ol className="space-y-2.5">
          {scenes.map((scene, idx) => {
            const isActive = idx === activeIndex;
            const isPast = idx < activeIndex;
            return (
              <li key={scene.id}>
                <button
                  type="button"
                  onClick={() => onJumpToScene(scene.id)}
                  aria-current={isActive ? 'step' : undefined}
                  className="group flex w-full items-center justify-end gap-2.5 text-right cursor-pointer"
                >
                  <span
                    className={`text-[11px] font-medium whitespace-nowrap transition-colors duration-150 ${
                      isActive
                        ? 'text-[var(--text-primary)]'
                        : 'text-[var(--text-muted)] group-hover:text-[var(--text-primary)]'
                    }`}
                  >
                    {scene.shortLabel}
                  </span>
                  <span
                    aria-hidden="true"
                    className={`block h-2 w-2 shrink-0 rounded-full transition-transform duration-150 ${
                      isActive
                        ? 'scale-125 bg-[var(--accent)] ring-4 ring-[var(--accent-soft)]'
                        : isPast
                          ? 'bg-[var(--accent)]/60'
                          : 'bg-[var(--border-strong)] group-hover:bg-[var(--accent)]/70'
                    }`}
                  />
                </button>
              </li>
            );
          })}
        </ol>
      </div>
    </nav>
  );
}
