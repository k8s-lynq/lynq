import type { Locale } from '@/lib/i18n/config';
import { de } from './de';
import { en, type PlaygroundMessages } from './en';
import { es } from './es';
import { fr } from './fr';
import { ja } from './ja';
import { ko } from './ko';
import { pt } from './pt';
import { zh } from './zh';

/** Server only: pages pass one locale's messages to the client, never this whole map. */
export const playgroundMessages: Record<Locale, PlaygroundMessages> = { en, ko, ja, zh, es, de, fr, pt };
export type { PlaygroundMessages, ReplMessages } from './en';
export { workbenchMessages } from './workbench';
