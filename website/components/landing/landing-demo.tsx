'use client';

import { useCallback, useRef, type ReactNode } from 'react';
import { LynqRepl } from '@/components/repl/lynq-repl';
import type { DemoEvent, SessionProps } from '@/components/repl/use-session';
import { en } from '@/lib/i18n/playground/en';
import { ClusterHero, type ClusterHeroHandle } from './cluster-hero';

const LANDING_TERMINAL_MESSAGES = {
  ...en.repl,
  simulated: 'The table and cluster are simulated. Lynq renders each object. A live LynqHub syncs every {interval}.',
  runForReal: 'Run on a real cluster →',
  youreIn: 'Type SQL or kubectl. Enter help for commands.',
};

interface LandingDemoProps {
  session: Omit<SessionProps, 'variant' | 'onDemoEvent'>;
  children: ReactNode;
  install?: ReactNode;
}

export function LandingDemo({ session, children, install }: LandingDemoProps) {
  const heroRef = useRef<ClusterHeroHandle>(null);
  const onDemoEvent = useCallback((event: DemoEvent) => heroRef.current?.receive(event), []);

  return (
    <>
      <section aria-label="Infrastructure as Data" className="relative isolate w-full px-4 pt-10 pb-[348px] md:pt-12 xl:pb-[356px]">
        {children}
        <ClusterHero ref={heroRef} />
      </section>
      <div className="mx-auto w-full max-w-6xl px-4 pb-16">
        <div className="hero-window" style={{ animationDelay: '0.3s' }}>
          <LynqRepl {...session} variant="hero" messages={session.messages ?? LANDING_TERMINAL_MESSAGES} tryHref="/docs/try" onDemoEvent={onDemoEvent} />
        </div>
        {install}
      </div>
    </>
  );
}
