'use client';

import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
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

const SOURCES = ['mysql', 'postgresql', 'sqlite'] as const;
const SCRIPTS = {
  postgresql: [
    "INSERT INTO customers (id) VALUES ('delta');",
    'kubectl get lynqnodes',
    "DELETE FROM customers WHERE id = 'delta';",
    'kubectl get deployments,services',
  ],
  sqlite: [
    "UPDATE customers SET active = 1 WHERE id = 'beta';",
    'kubectl get deployments,services',
    "UPDATE customers SET active = 0 WHERE id = 'acme';",
    'kubectl get lynqnodes',
  ],
};

interface LandingDemoProps {
  session: Omit<SessionProps, 'variant' | 'onDemoEvent'>;
  hubs: Record<typeof SOURCES[number], string>;
  children: ReactNode;
  install?: ReactNode;
}

export function LandingDemo({ session, hubs, children, install }: LandingDemoProps) {
  const [index, setIndex] = useState<number | null>(null);
  const [selection, setSelection] = useState(0);
  // Choose after hydration so the static export does not fix the opening example.
  useEffect(() => {
    const opening = Math.floor(Math.random() * SOURCES.length);
    setIndex(current => current ?? opening);
  }, []);
  const datasource = SOURCES[index ?? 0];
  const select = (source: typeof SOURCES[number]) => {
    setIndex(SOURCES.indexOf(source));
    setSelection(count => count + 1);
  };
  const next = useCallback(() => setIndex(i => ((i ?? 0) + 1) % SOURCES.length), []);
  const heroRef = useRef<ClusterHeroHandle>(null);
  const onDemoEvent = useCallback((event: DemoEvent) => heroRef.current?.receive(event), []);

  return (
    <>
      <section aria-label="Infrastructure as Data" className="relative isolate w-full px-4 pt-10 pb-[348px] md:pt-12 xl:pb-[356px]">
        {children}
        <ClusterHero ref={heroRef} datasource={datasource} onSelectDatasource={select} />
      </section>
      <div className="mx-auto w-full max-w-6xl px-4 pb-16">
        <div className="hero-window" style={{ visibility: index === null ? 'hidden' : undefined, animationDelay: '0.3s' }}>
          <LynqRepl key={`${selection}-${datasource}`} {...session} variant="hero" datasource={datasource}
            files={{ ...session.files, 'lynqhub.yaml': hubs[datasource] }}
            script={datasource === 'mysql' ? session.script : SCRIPTS[datasource]}
            onScriptComplete={next} messages={session.messages ?? LANDING_TERMINAL_MESSAGES} tryHref="/docs/try" onDemoEvent={onDemoEvent} />
        </div>
        {install}
      </div>
    </>
  );
}
