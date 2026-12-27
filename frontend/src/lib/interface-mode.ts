import { useAuth } from '@/features/auth/hooks/use-auth';

export type InterfaceMode = 'simple' | 'full';

/** True when every control is shown: signed out, or the account is not in simple mode. */
export function useFullInterface(): boolean {
  const { user } = useAuth();
  return !user || user.preferences?.interface_mode !== 'simple';
}

/** Switches the account between the simple and the full interface. */
export function useSetInterfaceMode(): (mode: InterfaceMode) => Promise<unknown> {
  const { updatePreferences } = useAuth();
  return mode => updatePreferences({ interface_mode: mode });
}
