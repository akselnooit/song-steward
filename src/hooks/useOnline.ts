import { useSyncExternalStore } from 'react'
import { onlineManager } from '@tanstack/react-query'

/** Czy telefon ma jakiekolwiek połączenie. Słaby zasięg to nadal `true`, bo telefon sam tego nie wie. */
export const useOnline = () =>
  useSyncExternalStore(l => onlineManager.subscribe(l), () => onlineManager.isOnline())
