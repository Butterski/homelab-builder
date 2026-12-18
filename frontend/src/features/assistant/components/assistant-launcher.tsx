import { memo } from 'react';
import { Sparkles } from 'lucide-react';
import { Button } from '../../../components/ui/button';
import { useAssistantStore } from '../store/assistant-store';

/**
 * Opens the assistant from the bottom right corner of the canvas, clear of
 * React Flow's attribution. The builder shows it while the panel is closed;
 * Ctrl+J does the same from anywhere on the canvas.
 */
export const AssistantLauncher = memo(function AssistantLauncher() {
  const setOpen = useAssistantStore(state => state.setOpen);
  return (
    <Button
      type="button"
      variant="outline"
      onClick={() => setOpen(true)}
      title="Open the assistant (Ctrl+J)"
      aria-keyshortcuts="Control+J"
      data-hide-export="true"
      className="builder-control-button absolute bottom-7 right-4 z-20 h-10 gap-2 rounded-full px-4 max-md:bottom-20"
    >
      <Sparkles className="size-4" aria-hidden="true" />
      Assistant
    </Button>
  );
});
