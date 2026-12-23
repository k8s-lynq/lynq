'use client';

import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { LynqRepl } from '@/components/repl/lynq-repl';
import type { DemoEvent, SessionProps } from '@/components/repl/use-session';
import { useLocale } from '@/components/i18n/locale';
import { localHref } from '@/lib/i18n/config';
import { ClusterHero } from './cluster-hero';
import type { ClusterHeroHandle } from './cluster-hero-state';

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
  session: Omit<SessionProps, 'variant' | 'onDemoEvent' | 'getPods' | 'onTakeOver' | 'paused'>;
  hubs: Record<typeof SOURCES[number], string>;
  children: ReactNode;
  install?: ReactNode;
}

export function LandingDemo({ session, hubs, children, install }: LandingDemoProps) {
  const [index, setIndex] = useState<number | null>(null);
  const [selection, setSelection] = useState(0);
  // Once the visitor has the terminal, no database starts its script again.
  const [taken, setTaken] = useState(false);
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
  const locale = useLocale();
  const heroRef = useRef<ClusterHeroHandle>(null);
  const onDemoEvent = useCallback((event: DemoEvent) => heroRef.current?.receive(event), []);
  const getPods = useCallback(() => heroRef.current?.pods() ?? [], []);

  const stageRef = useRef<HTMLDivElement>(null);
  const [inView, setInView] = useState(false);
  useEffect(() => {
    let onScreen = false;
    const update = () => setInView(onScreen && !document.hidden);
    const observer = new IntersectionObserver((entries) => {
      onScreen = entries.at(-1)!.isIntersecting;
      update();
    });
    observer.observe(stageRef.current!);
    document.addEventListener('visibilitychange', update);
    return () => {
      observer.disconnect();
      document.removeEventListener('visibilitychange', update);
    };
  }, []);

  return (
    <div ref={stageRef}>
      <ClusterHero ref={heroRef} schema={session.schema} seed={session.seed} prerendered={session.prerendered} syncInterval={session.syncInterval}
        datasource={index === null ? undefined : datasource} onSelectDatasource={select} running={inView}>
        {children}
      </ClusterHero>
      <div className="mx-auto w-full max-w-6xl px-4 pb-16">
        <div className="hero-window" style={{ visibility: index === null ? 'hidden' : undefined, animationDelay: '0.3s' }}>
          <LynqRepl key={`${selection}-${datasource}`} {...session} variant="hero" datasource={datasource}
            files={{ ...session.files, 'lynqhub.yaml': hubs[datasource] }}
            script={taken ? undefined : datasource === 'mysql' ? session.script : SCRIPTS[datasource]}
            paused={!inView} onTakeOver={() => setTaken(true)} onScriptComplete={next} messages={session.messages} tryHref={localHref(locale, '/docs/try')} onDemoEvent={onDemoEvent} getPods={getPods} />
        </div>
        {install}
      </div>
    </div>
  );
}
