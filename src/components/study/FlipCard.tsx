import type { MouseEvent, ReactNode } from 'react';
import { RotateCw } from 'lucide-react';
import { stripMarkdown } from '@/lib/markdown/render';
import { usePreferences } from '@/state/preferences';
import { cn } from '@/lib/utils';
import { CARD_MIN_H } from './CardFace';

interface Props {
  flipped: boolean;
  onFlip: () => void;
  front: ReactNode;
  back: ReactNode;
  /** Plain text of the answer side, announced to screen readers on flip. */
  backText: string;
}

/**
 * Two-sided card with a 3D flip. With reduced motion only the visible side is
 * rendered. Give it a `key` per card so a new card never animates from the
 * previous card's answer side.
 */
export function FlipCard({ flipped, onFlip, front, back, backText }: Props) {
  const { reducedMotion } = usePreferences();

  // Tapping anywhere flips, but links and buttons inside the card keep working.
  const onClick = (e: MouseEvent) => {
    if (!(e.target as HTMLElement).closest('a, button')) onFlip();
  };

  const face = (content: ReactNode, isBack: boolean) => {
    const hidden = isBack !== flipped;
    return (
      <div
        aria-hidden={hidden || undefined}
        // `inert` keeps links on the hidden side out of the tab order.
        {...(hidden ? { inert: '' } : {})}
        className={cn(
          'panel flex select-none flex-col items-center justify-between gap-4 px-5 py-5 text-center [grid-area:1/1] sm:px-10 sm:py-7',
          CARD_MIN_H,
          !reducedMotion && '[-webkit-backface-visibility:hidden] [backface-visibility:hidden]',
          !reducedMotion && isBack && '[transform:rotateY(180deg)]',
          isBack && 'border-accent/40',
        )}
      >
        <div className="flex w-full flex-1 flex-col items-center justify-center">{content}</div>
        <button type="button" onClick={onFlip} className="inline-flex min-h-8 items-center gap-1.5 rounded-lg px-2 text-xs font-medium text-muted hover:text-accent coarse:min-h-11">
          <RotateCw className="h-3.5 w-3.5" aria-hidden />
          {isBack ? 'Show question' : 'Flip card'}
        </button>
      </div>
    );
  };

  return (
    <div className="cursor-pointer [perspective:1600px]" onClick={onClick}>
      {reducedMotion ? (
        <div className="grid">{flipped ? face(back, true) : face(front, false)}</div>
      ) : (
        <div className={cn('grid transition-transform duration-500 ease-out [transform-style:preserve-3d]', flipped && '[transform:rotateY(180deg)]')}>
          {face(front, false)}
          {face(back, true)}
        </div>
      )}
      <p className="sr-only" aria-live="polite">
        {flipped ? `Answer: ${stripMarkdown(backText)}` : ''}
      </p>
    </div>
  );
}
