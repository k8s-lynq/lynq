'use client';

import { useSyncExternalStore } from 'react';

const never = () => () => {};
/** False in the static page and while React hydrates it, true from then on. */
export const useHydrated = () => useSyncExternalStore(never, () => true, () => false);
