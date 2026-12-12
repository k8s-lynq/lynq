import { PlaygroundPage, playgroundMetadata } from '@/components/playground-page';

export const metadata = playgroundMetadata('en');

export default function Page() {
  return <PlaygroundPage locale="en" />;
}
