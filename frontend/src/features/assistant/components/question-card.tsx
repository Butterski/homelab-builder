import { useState } from 'react';
import { ArrowUp } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { TickBox } from '@/components/ui/tick-box';
import type { ChatItem } from '../store/assistant-store';

type QuestionItem = Extract<ChatItem, { kind: 'question' }>;

type QuestionCardProps = {
  item: QuestionItem;
  /** False while a turn runs or the question was answered. */
  canAnswer: boolean;
  /** Sends the answer as the next message. */
  onAnswer: (text: string) => void;
};

/**
 * A choice the assistant asked for. One option is answered with a click;
 * when several may be picked, they are ticked and sent together. Every text
 * here comes from the model and is shown as plain text.
 */
export function QuestionCard({ item, canAnswer, onAnswer }: QuestionCardProps) {
  const [picked, setPicked] = useState<string[]>([]);
  const disabled = !canAnswer || item.answered;

  return (
    <div className="space-y-2 rounded-md border px-3 py-2.5" data-testid="question-card">
      <p className="text-sm font-medium">{item.question}</p>
      {item.multiple ? (
        <>
          <ul className="space-y-1.5">
            {item.options.map(option => (
              <li key={option.label}>
                <label className="flex items-start gap-2 text-sm">
                  <TickBox
                    className="mt-0.5"
                    checked={picked.includes(option.label)}
                    disabled={disabled}
                    onChange={event => {
                      const on = event.target.checked;
                      setPicked(current =>
                        on ? [...current, option.label] : current.filter(entry => entry !== option.label),
                      );
                    }}
                  />
                  <span className="min-w-0">
                    <span className="block">{option.label}</span>
                    {option.description && (
                      <span className="block text-xs text-muted-foreground">{option.description}</span>
                    )}
                  </span>
                </label>
              </li>
            ))}
          </ul>
          <Button
            size="sm"
            disabled={disabled || picked.length === 0}
            // In the order the assistant listed them, whatever order they were ticked in.
            onClick={() =>
              onAnswer(
                item.options
                  .filter(option => picked.includes(option.label))
                  .map(option => option.label)
                  .join(', '),
              )
            }
          >
            <ArrowUp />
            Send
          </Button>
        </>
      ) : (
        <ul className="space-y-1.5">
          {item.options.map(option => (
            <li key={option.label}>
              <button
                type="button"
                disabled={disabled}
                onClick={() => onAnswer(option.label)}
                className="w-full rounded-md border px-3 py-2 text-left text-sm transition-colors hover:cursor-pointer hover:bg-accent focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-60 disabled:hover:bg-transparent"
              >
                <span className="block">{option.label}</span>
                {option.description && (
                  <span className="block text-xs text-muted-foreground">{option.description}</span>
                )}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
