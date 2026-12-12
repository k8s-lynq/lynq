import * as client from './illustration';
import * as sequence from './illustration-sequence';
import { getLocale } from '@/lib/i18n/server';
import { videoMessages } from '@/lib/i18n/messages';
import type { ComponentProps } from 'react';

/** An <Illustration> whose text is in the page's locale. */
export function Illustration(props: ComponentProps<typeof client.Illustration>) {
  return <client.Illustration {...props} strings={videoMessages(getLocale(), props.id)} />;
}

export function IllustrationSequence({ items, ...props }: ComponentProps<typeof sequence.IllustrationSequence>) {
  return <sequence.IllustrationSequence {...props} items={items.map((i) => ({ ...i, strings: videoMessages(getLocale(), i.id) }))} />;
}
