import { useRef } from 'react';
import { motion, useScroll, useTransform } from 'motion/react';
import { useMotionPreference } from '../theme/MotionProvider.tsx';

interface StepItem {
  num: string;
  title: string;
  example: string;
  icon: 'setup' | 'ask' | 'fix';
}

const STEPS: StepItem[] = [
  {
    num: '01',
    title: 'Add your brand and competitors',
    example: 'Example: Track "Northstar", 3 rivals, and 4 key product facts.',
    icon: 'setup',
  },
  {
    num: '02',
    title: 'Ask AI the questions your buyers ask, live or by pasting real answers',
    example: 'Example: Compare live model runs side-by-side with pasted ChatGPT and Claude replies.',
    icon: 'ask',
  },
  {
    num: '03',
    title: 'See the gaps, fix them, and re-test',
    example: 'Example: Spot where rivals appear first, inspect the exact answers, and check again after updates.',
    icon: 'fix',
  },
];

function StepSvg({ icon, animate }: { icon: StepItem['icon']; animate: boolean }) {
  if (icon === 'setup') {
    return (
      <svg
        width="40"
        height="40"
        viewBox="0 0 40 40"
        fill="none"
        aria-hidden="true"
        className="text-[var(--text-primary)]"
      >
        <rect
          x="5"
          y="7"
          width="30"
          height="26"
          rx="5"
          stroke="currentColor"
          strokeOpacity="0.35"
          strokeWidth="1.5"
        />
        <motion.circle
          cx="14"
          cy="17"
          r="3.2"
          stroke="var(--accent)"
          strokeWidth="1.6"
          initial={false}
          animate={animate ? { scale: [1, 1.08, 1] } : undefined}
          transition={{ duration: 0.28 }}
        />
        <line
          x1="21"
          y1="15.5"
          x2="30"
          y2="15.5"
          stroke="currentColor"
          strokeOpacity="0.8"
          strokeWidth="1.5"
        />
        <line
          x1="21"
          y1="20"
          x2="27"
          y2="20"
          stroke="currentColor"
          strokeOpacity="0.4"
          strokeWidth="1.5"
        />
        <line
          x1="10"
          y1="26.5"
          x2="30"
          y2="26.5"
          stroke="var(--accent)"
          strokeOpacity="0.65"
          strokeWidth="1.5"
        />
      </svg>
    );
  }

  if (icon === 'ask') {
    return (
      <svg
        width="40"
        height="40"
        viewBox="0 0 40 40"
        fill="none"
        aria-hidden="true"
        className="text-[var(--text-primary)]"
      >
        <rect
          x="5"
          y="8"
          width="21"
          height="16"
          rx="4"
          stroke="currentColor"
          strokeOpacity="0.42"
          strokeWidth="1.5"
        />
        <rect
          x="14"
          y="16"
          width="21"
          height="16"
          rx="4"
          fill="var(--bg-surface)"
          stroke="var(--accent)"
          strokeWidth="1.5"
        />
        <line
          x1="19"
          y1="22"
          x2="30"
          y2="22"
          stroke="currentColor"
          strokeOpacity="0.82"
          strokeWidth="1.5"
        />
        <line
          x1="19"
          y1="26.5"
          x2="26"
          y2="26.5"
          stroke="var(--accent)"
          strokeOpacity="0.75"
          strokeWidth="1.5"
        />
      </svg>
    );
  }

  return (
    <svg
      width="40"
      height="40"
      viewBox="0 0 40 40"
      fill="none"
      aria-hidden="true"
      className="text-[var(--text-primary)]"
    >
      <circle cx="20" cy="20" r="13.5" stroke="currentColor" strokeOpacity="0.3" strokeWidth="1.5" />
      <circle cx="20" cy="20" r="7.5" stroke="var(--accent)" strokeWidth="1.5" strokeDasharray="3 3" />
      <path
        d="M15.5 20.3L18.5 23.2L24.8 16.8"
        stroke="var(--signal-present)"
        strokeWidth="1.8"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

export function HowItWorksSection() {
  const { isFull, isOff, easeSettle } = useMotionPreference();
  const containerRef = useRef<HTMLDivElement>(null);

  const { scrollYProgress } = useScroll({
    target: containerRef,
    offset: ['start 82%', 'center 48%'],
  });
  const lineScale = useTransform(scrollYProgress, [0, 1], [0, 1]);

  return (
    <section
      id="how-it-works"
      aria-labelledby="how-heading"
      className="scroll-mt-20 py-16 sm:py-24"
    >
      <div className="mx-auto max-w-[1200px] px-4 sm:px-6" ref={containerRef}>
        <div className="max-w-2xl">
          <p className="font-mono-data text-xs text-[var(--accent)]">How it works</p>
          <h2
            id="how-heading"
            className="font-display mt-2 text-3xl font-medium tracking-tight text-[var(--text-primary)] sm:text-4xl"
          >
            Three straightforward steps from question to proof
          </h2>
        </div>

        <div className="relative mt-10">
          {/* Desktop scroll-drawn horizontal connector line */}
          <div
            aria-hidden="true"
            className="pointer-events-none absolute top-[54px] right-[16%] left-[16%] hidden lg:block"
          >
            <svg viewBox="0 0 600 8" className="h-2 w-full overflow-visible">
              <line
                x1="0"
                y1="4"
                x2="600"
                y2="4"
                stroke="var(--border-strong)"
                strokeOpacity="0.55"
                strokeWidth="1.5"
                strokeDasharray="4 4"
              />
              {isFull ? (
                <motion.line
                  x1="0"
                  y1="4"
                  x2="600"
                  y2="4"
                  stroke="var(--accent)"
                  strokeWidth="2"
                  style={{ pathLength: lineScale }}
                />
              ) : (
                <line
                  x1="0"
                  y1="4"
                  x2="600"
                  y2="4"
                  stroke="var(--accent)"
                  strokeWidth="1.8"
                  strokeOpacity="0.65"
                />
              )}
            </svg>
          </div>

          <div className="grid grid-cols-1 gap-5 lg:grid-cols-3">
            {STEPS.map((step, idx) => (
              <motion.article
                key={step.num}
                initial={isOff ? false : { opacity: 0, y: 12 }}
                whileInView={isOff ? undefined : { opacity: 1, y: 0 }}
                viewport={{ once: true, amount: 0.25 }}
                transition={{
                  duration: 0.28,
                  delay: isFull ? idx * 0.08 : 0,
                  ease: easeSettle,
                }}
                className="glass-card group flex flex-col justify-between rounded-xl p-6 transition-transform duration-200 hover:-translate-y-1"
              >
                <div>
                  <div className="flex items-center justify-between gap-3">
                    <div className="flex h-12 w-12 items-center justify-center rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-inset)]">
                      <StepSvg icon={step.icon} animate={isFull} />
                    </div>
                    <span className="font-mono-data text-xs text-[var(--accent)]">{step.num}</span>
                  </div>

                  <h3 className="font-display mt-5 text-xl font-medium leading-snug text-[var(--text-primary)]">
                    {step.title}
                  </h3>
                </div>

                <p className="mt-5 border-t border-[var(--border-hairline)] pt-3.5 text-xs leading-relaxed text-[var(--text-muted)] transition-colors duration-200 group-hover:text-[var(--text-primary)]">
                  {step.example}
                </p>
              </motion.article>
            ))}
          </div>
        </div>
      </div>
    </section>
  );
}
