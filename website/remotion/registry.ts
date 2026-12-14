// Every illustration, by id. The site (<Illustration id="…" />) and the Remotion CLI (Root.tsx)
// both read this list, so a composition registered here is playable in docs and renderable to
// a still/video. Add new entries in alphabetical order.
import type { ComponentType } from 'react';
import { FPS } from './theme';
import { BlastRadius, blastRadiusMeta } from './compositions/blast-radius';
import { ConflictPolicy, conflictPolicyMeta } from './compositions/conflict-policy';
import { CreationPolicy, creationPolicyMeta } from './compositions/creation-policy';
import { DeletionPolicy, deletionPolicyMeta } from './compositions/deletion-policy';
import { DependencyCycle, dependencyCycleMeta } from './compositions/dependency-cycle';
import { DependencyParallel, dependencyParallelMeta } from './compositions/dependency-parallel';
import { DependencyWaitForReady, dependencyWaitForReadyMeta } from './compositions/dependency-wait-for-ready';
import { FieldIgnore, fieldIgnoreMeta } from './compositions/field-ignore';
import { LifecycleHooks, lifecycleHooksMeta } from './compositions/lifecycle-hooks';
import { LynqLoop, lynqLoopMeta } from './compositions/lynq-loop';
import { OrphanLifecycle, orphanLifecycleMeta } from './compositions/orphan-lifecycle';
import { PaperSignUp, paperSignUpMeta } from './compositions/paper-sign-up';
import { PlaygroundEngine, playgroundEngineMeta } from './compositions/playground-engine';
import { ReleaseDatasources, releaseDatasourcesMeta } from './compositions/release-datasources';
import { RestartLoop, restartLoopMeta } from './compositions/restart-loop';
import { RestartPaced, restartPacedMeta } from './compositions/restart-paced';
import { RestartStall, restartStallMeta } from './compositions/restart-stall';
import { RolloutContrast, rolloutContrastMeta } from './compositions/rollout-contrast';
import { RolloutMaxskew, rolloutMaxskewMeta } from './compositions/rollout-maxskew';
import { WebhookCertificate, webhookCertificateMeta } from './compositions/webhook-certificate';
import type { ThemeName } from './theme';

export interface IllustrationMeta {
  id: string;
  /** Short name, used as the accessible name of the player. */
  title: string;
  /** Shown after "Illustration ·" in the scene and under the player. */
  caption: string;
  inlineCaption?: string;
  /** Full description of what happens, for screen readers and the reduced-motion fallback. */
  alt: string;
  /** Description for a differently staged landing variant. */
  inlineAlt?: string;
  inlineTiming?: { durationInSeconds: number; posterSeconds: number };
  durationInSeconds: number;
  /** The single most explanatory moment: the reduced-motion frame and the rendered poster. */
  posterSeconds: number;
  /** A stacked layout for narrow screens (inline only), passed as `layout: 'portrait'`. */
  portrait?: { width: number; height: number };
  /** Variants of one concept, shown as tabs; the selected id is passed as the `scenario` prop. */
  scenarios?: { id: string; label: string }[];
}

export interface IllustrationProps {
  themeName?: ThemeName;
  scenario?: string;
  transparent?: boolean;
  layout?: 'portrait';
}

export interface IllustrationEntry {
  meta: IllustrationMeta;
  component: ComponentType<IllustrationProps>;
}

export const illustrations: Record<string, IllustrationEntry> = {
  [blastRadiusMeta.id]: { meta: blastRadiusMeta, component: BlastRadius },
  [conflictPolicyMeta.id]: { meta: conflictPolicyMeta, component: ConflictPolicy },
  [creationPolicyMeta.id]: { meta: creationPolicyMeta, component: CreationPolicy },
  [deletionPolicyMeta.id]: { meta: deletionPolicyMeta, component: DeletionPolicy },
  [dependencyCycleMeta.id]: { meta: dependencyCycleMeta, component: DependencyCycle },
  [dependencyParallelMeta.id]: { meta: dependencyParallelMeta, component: DependencyParallel },
  [dependencyWaitForReadyMeta.id]: { meta: dependencyWaitForReadyMeta, component: DependencyWaitForReady },
  [fieldIgnoreMeta.id]: { meta: fieldIgnoreMeta, component: FieldIgnore },
  [lifecycleHooksMeta.id]: { meta: lifecycleHooksMeta, component: LifecycleHooks },
  [lynqLoopMeta.id]: { meta: lynqLoopMeta, component: LynqLoop },
  [orphanLifecycleMeta.id]: { meta: orphanLifecycleMeta, component: OrphanLifecycle },
  [paperSignUpMeta.id]: { meta: paperSignUpMeta, component: PaperSignUp },
  [playgroundEngineMeta.id]: { meta: playgroundEngineMeta, component: PlaygroundEngine },
  [releaseDatasourcesMeta.id]: { meta: releaseDatasourcesMeta, component: ReleaseDatasources },
  [restartLoopMeta.id]: { meta: restartLoopMeta, component: RestartLoop },
  [restartPacedMeta.id]: { meta: restartPacedMeta, component: RestartPaced },
  [restartStallMeta.id]: { meta: restartStallMeta, component: RestartStall },
  [rolloutContrastMeta.id]: { meta: rolloutContrastMeta, component: RolloutContrast },
  [rolloutMaxskewMeta.id]: { meta: rolloutMaxskewMeta, component: RolloutMaxskew },
  [webhookCertificateMeta.id]: { meta: webhookCertificateMeta, component: WebhookCertificate },
};

export const durationInFrames = (m: IllustrationMeta, inline = false) =>
  Math.round((inline ? m.inlineTiming?.durationInSeconds ?? m.durationInSeconds : m.durationInSeconds) * FPS);
export const posterFrame = (m: IllustrationMeta, inline = false) =>
  Math.round((inline ? m.inlineTiming?.posterSeconds ?? m.posterSeconds : m.posterSeconds) * FPS);
