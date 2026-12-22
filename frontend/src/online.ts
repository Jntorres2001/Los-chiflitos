import { useSyncExternalStore } from 'react';
const subscribe = (f: () => void) => { addEventListener('online', f); addEventListener('offline', f); return () => { removeEventListener('online', f); removeEventListener('offline', f); }; };
export const useOnline = () => useSyncExternalStore(subscribe, () => navigator.onLine);
