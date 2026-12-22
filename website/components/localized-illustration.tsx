import * as client from './illustration';
import { getLocale } from '@/lib/i18n/server';
import { videoMessages } from '@/lib/i18n/messages';
import type { ComponentProps } from 'react';

/** An <Illustration> whose text is in the page's locale. */
export function Illustration(props: ComponentProps<typeof client.Illustration>) {
  return <client.Illustration {...props} strings={videoMessages(getLocale(), props.id)} />;
}
