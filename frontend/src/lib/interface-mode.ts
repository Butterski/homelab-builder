import { toast } from 'sonner';
import { useAuth } from '@/features/auth/hooks/use-auth';
import { errorMessage } from '@/lib/utils';

export type InterfaceMode = 'simple' | 'full';

/** True when every control is shown: signed out, or the account is not in simple mode. */
export function useFullInterface(): boolean {
  const { user } = useAuth();
  return !user || user.preferences?.interface_mode !== 'simple';
}

/** Switches the account between the simple and the full interface; a failure shows a toast with the reason. */
export function useSetInterfaceMode(): (mode: InterfaceMode) => Promise<void> {
  const { updatePreferences } = useAuth();
  return async mode => {
    try {
      await updatePreferences({ interface_mode: mode });
    } catch (error) {
      toast.error(errorMessage(error, 'The interface could not be switched.'));
    }
  };
}
