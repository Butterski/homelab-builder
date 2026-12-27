import type { InputHTMLAttributes, Ref, SelectHTMLAttributes } from 'react';
import { cn } from '@/lib/utils';

/**
 * The look of a cell editor: text until it is pointed at (a hairline) or
 * focused (a ring). Its negative margin puts the text where the column's
 * header text starts.
 */
const EDITOR =
  'h-7 rounded-sm border border-transparent px-1.5 text-foreground transition-colors placeholder:text-muted-foreground hover:border-border focus-visible:border-ring focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring disabled:cursor-default disabled:hover:border-transparent aria-invalid:border-destructive';

/** A missing value in a table: one em dash, in the text face so it looks the same in every column. */
export function Missing() {
  return <span className="font-sans text-muted-foreground">—</span>;
}

/**
 * An input that reads like the text of its cell and is as wide as that text,
 * so the column fits its content; `maxWidth` caps it, and longer text is cut
 * with an ellipsis and shown whole in the title.
 */
export function CellInput({
  value,
  placeholder = '—',
  mono,
  end,
  maxWidth,
  className,
  ref,
  ...props
}: Omit<InputHTMLAttributes<HTMLInputElement>, 'value'> & {
  value: string;
  mono?: boolean;
  end?: boolean;
  /** A Tailwind max-width class for the cell; none for addresses, which are shown whole. */
  maxWidth?: string;
  ref?: Ref<HTMLInputElement>;
}) {
  // An empty mono cell shows its placeholder (the em dash) in the text face, as every missing value.
  const face = mono ? 'font-mono text-[0.8125rem] tabular-nums placeholder:font-sans' : 'text-sm';
  return (
    <span className={cn('relative -mx-[7px] block', maxWidth)}>
      {/* The text sets the width; the input lies over it. */}
      <span
        aria-hidden="true"
        className={cn(
          'invisible block h-7 overflow-hidden whitespace-pre border border-transparent px-1.5 leading-[26px]',
          value ? face : 'text-sm',
        )}
      >
        {value || placeholder}
      </span>
      <input
        {...props}
        ref={ref}
        size={1}
        value={value}
        placeholder={placeholder}
        title={value || undefined}
        className={cn(EDITOR, 'absolute inset-0 w-full truncate bg-transparent', face, end && 'text-right', className)}
      />
    </span>
  );
}

/** A select that reads like the text of its cell, with the look of `CellInput`. */
export function CellSelect({ className, ...props }: SelectHTMLAttributes<HTMLSelectElement>) {
  return <select {...props} className={cn(EDITOR, '-mx-[7px] bg-background text-sm', className)} />;
}
