import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Loader2, SlidersHorizontal } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { Switch } from '@/components/ui/switch';
import { Textarea } from '@/components/ui/textarea';
import { errorMessage } from '@/lib/utils';
import {
  chatApi,
  type BuildAssistantSettings as Settings,
  type BuildAssistantSettingsUpdate,
} from '../api/chat';

/** Matches the server's limit for standing rules. */
const MAX_RULES_CHARS = 4000;

const settingsKey = (buildId: string) => ['assistant-build-settings', buildId];

function SettingsForm({ buildId }: { buildId: string }) {
  const queryClient = useQueryClient();
  const { data: settings, isLoading, isError } = useQuery({
    queryKey: settingsKey(buildId),
    queryFn: () => chatApi.buildSettings(buildId),
  });
  const update = useMutation({
    mutationFn: (changes: BuildAssistantSettingsUpdate) => chatApi.updateBuildSettings(buildId, changes),
    onSuccess: saved => queryClient.setQueryData<Settings>(settingsKey(buildId), saved),
    onError: error => toast.error(errorMessage(error, 'Could not save the assistant settings of this project.')),
  });
  // What is typed; null while the field shows the saved rules.
  const [rules, setRules] = useState<string | null>(null);

  if (isLoading) {
    return (
      <p className="flex items-center gap-2 text-sm text-muted-foreground">
        <Loader2 className="size-4 animate-spin" aria-hidden="true" />
        Loading…
      </p>
    );
  }
  if (isError || !settings) {
    return <p className="text-sm text-destructive">Could not load the assistant settings of this project.</p>;
  }

  const saveRules = () => {
    if (rules === null || rules === settings.rules) return;
    update.mutate({ rules }, { onSuccess: () => setRules(null) });
  };

  return (
    <div className="space-y-4">
      <div className="space-y-1.5">
        <Label htmlFor="build-assistant-rules">Rules for this project</Label>
        <Textarea
          id="build-assistant-rules"
          value={rules ?? settings.rules}
          onChange={event => setRules(event.target.value)}
          onBlur={saveRules}
          maxLength={MAX_RULES_CHARS}
          rows={4}
          placeholder="e.g. Keep everything in the 19-inch rack. Prefer used enterprise hardware."
        />
        <p className="text-xs text-muted-foreground">
          The assistant follows these in every message about this project. Saved when you leave the
          field.
        </p>
      </div>
      <div className="flex items-start justify-between gap-3">
        <div className="space-y-1">
          <Label htmlFor="build-assistant-auto-apply">Apply proposals automatically</Label>
          <p className="text-xs text-muted-foreground">
            Proposals that only add or change things, have no network errors and at most 25 changes
            are applied as soon as they arrive; you can undo them. Anything else waits for your
            review.
          </p>
        </div>
        <Switch
          id="build-assistant-auto-apply"
          checked={settings.auto_apply}
          disabled={update.isPending}
          onCheckedChange={checked => update.mutate({ auto_apply: checked })}
        />
      </div>
    </div>
  );
}

/** The assistant's settings for the open project, from the chat's header. */
export function BuildAssistantSettings({ buildId }: { buildId: string }) {
  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button
          variant="ghost"
          size="icon"
          className="size-8"
          aria-label="Assistant settings for this project"
          title="Assistant settings for this project"
        >
          <SlidersHorizontal />
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-80">
        <SettingsForm buildId={buildId} />
      </PopoverContent>
    </Popover>
  );
}
