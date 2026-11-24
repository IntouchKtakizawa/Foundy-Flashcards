import { useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { ArrowLeftRight, Check, ChevronLeft, ChevronRight, Flag, Lightbulb, RotateCcw, Shuffle } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { Kbd } from '@/components/ui/misc';
import { logReview, setCardFlag } from '@/db/repo';
import { usePreferences } from '@/state/preferences';
import { cn, shuffle } from '@/lib/utils';
import type { Flashcard } from '@/types';
import { CARD_MIN_H, CardFace, Explanation, HintBox, ModeProgress, StickyActions } from './CardFace';
import { useSwipe } from './useSwipe';
import { useStudyKeys } from './useStudyKeys';
import type { ModeProps } from './types';

export function ClassicMode({ cards, sessionId, onComplete }: ModeProps) {
  const { reducedMotion, prefs } = usePreferences();
  const [order, setOrder] = useState<Flashcard[]>(cards);
  const [shuffled, setShuffled] = useState(false);
  const [reversed, setReversed] = useState(false);
  const [index, setIndex] = useState(0);
  const [flipped, setFlipped] = useState(false);
  const [showHint, setShowHint] = useState(false);
  const [assess, setAssess] = useState<Record<string, boolean>>({});
  const [flags, setFlags] = useState<Record<string, boolean>>(() => Object.fromEntries(cards.map((c) => [c.id, !!c.flagged])));
  const viewStart = useRef(Date.now());
  const viewed = useRef(new Set<string>());

  const card = order[index];

  useEffect(() => {
    setFlipped(false);
    setShowHint(false);
    viewStart.current = Date.now();
    if (card) viewed.current.add(card.id);
  }, [index, order, card]);

  const finishWith = (map: Record<string, boolean>) => {
    const ids = Object.keys(map);
    const correct = ids.filter((id) => map[id]).length;
    onComplete({
      total: Math.max(ids.length, viewed.current.size),
      correct,
      incorrect: ids.length - correct,
      missedCardIds: ids.filter((id) => !map[id]),
    });
  };

  const go = (delta: number) => setIndex((i) => Math.min(order.length - 1, Math.max(0, i + delta)));
  const flip = () => setFlipped((f) => !f);

  const toggleShuffle = () => {
    const next = !shuffled;
    setShuffled(next);
    setOrder(next ? shuffle(cards) : cards);
    setIndex(0);
  };

  const toggleFlag = async () => {
    const next = !flags[card.id];
    setFlags((f) => ({ ...f, [card.id]: next }));
    await setCardFlag(card.id, next);
  };

  const rate = (ok: boolean) => {
    const first = !(card.id in assess);
    const map = { ...assess, [card.id]: ok };
    setAssess(map);
    if (first) {
      void logReview({ cardId: card.id, deckId: card.deckId, sessionId, mode: 'classic', correct: ok, durationMs: Date.now() - viewStart.current });
    }
    if (index < order.length - 1) setIndex(index + 1);
    else if (Object.keys(map).length >= order.length) finishWith(map);
  };

  const swipe = useSwipe({ onSwipeLeft: () => go(1), onSwipeRight: () => go(-1), animate: !reducedMotion });

  useStudyKeys((e) => {
    if (!card) return;
    const k = e.key.toLowerCase();
    if (e.key === ' ' || e.key === 'Enter') {
      e.preventDefault();
      flip();
    } else if (e.key === 'ArrowRight') go(1);
    else if (e.key === 'ArrowLeft') go(-1);
    else if (k === 'f') void toggleFlag();
    else if (k === 'h' && card.hint) setShowHint(true);
    else if (flipped && e.key === '1') rate(false);
    else if (flipped && e.key === '2') rate(true);
  });

  if (!card) return null;

  const front = reversed ? { label: 'Answer', text: card.answer, image: card.answerImage } : { label: 'Question', text: card.question, image: card.questionImage };
  const back = reversed ? { label: 'Question', text: card.question, image: card.questionImage } : { label: 'Answer', text: card.answer, image: card.answerImage };

  const assessed = Object.keys(assess).length;
  const faceClass = cn('flex flex-col items-center justify-center px-5 py-6 sm:px-10 sm:py-8', CARD_MIN_H);
  const cardLabel = flipped ? `${back.label} side. Activate to show the ${front.label.toLowerCase()}.` : `${front.label} side. Activate to reveal the ${back.label.toLowerCase()}.`;

  const onCardKey = (e: React.KeyboardEvent) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      flip();
    }
  };

  return (
    <div>
      <ModeProgress
        current={index}
        total={order.length}
        right={
          <span>
            {assessed} assessed{flags[card.id] && <span className="ml-2 text-warning">· Marked for revision</span>}
          </span>
        }
      />

      {/* Secondary options: icon-only on phones so they don't crowd the card. */}
      <div className="mb-3 flex items-center gap-2" role="toolbar" aria-label="Card options">
        <Button size="sm" variant={shuffled ? 'soft' : 'outline'} icon={<Shuffle className="h-3.5 w-3.5" />} onClick={toggleShuffle} aria-pressed={shuffled} aria-label="Shuffle" title="Shuffle">
          <span className="hidden sm:inline">Shuffle</span>
        </Button>
        <Button size="sm" variant={reversed ? 'soft' : 'outline'} icon={<ArrowLeftRight className="h-3.5 w-3.5" />} onClick={() => setReversed((r) => !r)} aria-pressed={reversed} aria-label="Answer first" title="Show the answer side first">
          <span className="hidden sm:inline">Answer first</span>
        </Button>
        <Button size="sm" variant={flags[card.id] ? 'soft' : 'outline'} icon={<Flag className="h-3.5 w-3.5" />} onClick={toggleFlag} aria-pressed={!!flags[card.id]} aria-label="Mark for revision" title="Mark for revision">
          <span className="hidden sm:inline">{flags[card.id] ? 'Marked' : 'Mark'}</span>
        </Button>
        {card.hint && !showHint && (
          <Button variant="ghost" size="sm" icon={<Lightbulb className="h-4 w-4" />} onClick={() => setShowHint(true)} className="ml-auto">
            Hint
          </Button>
        )}
      </div>

      <div {...swipe.handlers} style={swipe.style}>
      {reducedMotion ? (
        <div role="button" tabIndex={0} aria-label={cardLabel} onClick={flip} onKeyDown={onCardKey} className="panel cursor-pointer select-none">
          <AnimatePresence mode="wait" initial={false}>
            <motion.div key={`${card.id}-${flipped}`} initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.12 }} className={faceClass}>
              {flipped ? (
                <CardFace label={back.label} text={back.text} image={back.image}>
                  <Explanation text={card.explanation} />
                </CardFace>
              ) : (
                <CardFace label={front.label} text={front.text} image={front.image} />
              )}
            </motion.div>
          </AnimatePresence>
        </div>
      ) : (
        <div className="flip-scene">
          <div role="button" tabIndex={0} aria-label={cardLabel} onClick={flip} onKeyDown={onCardKey} className={cn('flip-card grid cursor-pointer select-none rounded-xl', flipped && 'is-flipped')}>
            <div className={cn('flip-face panel [grid-area:1/1]', faceClass)} aria-hidden={flipped}>
              <CardFace label={front.label} text={front.text} image={front.image} />
            </div>
            <div className={cn('flip-face flip-back panel [grid-area:1/1]', faceClass)} aria-hidden={!flipped}>
              <CardFace label={back.label} text={back.text} image={back.image}>
                <Explanation text={card.explanation} />
              </CardFace>
            </div>
          </div>
        </div>
      )}
      </div>
      <p className="mt-2 text-center text-xs text-muted coarse:block hidden">Tap the card to flip · swipe to move between cards</p>

      {showHint && card.hint && <HintBox text={card.hint} />}

      <StickyActions>
        <div className="flex items-center gap-2">
          <Button variant="outline" size="icon" onClick={() => go(-1)} disabled={index === 0} aria-label="Previous card" className={cn('h-12 w-12 coarse:h-12 coarse:w-12', flipped && 'max-sm:hidden')}>
            <ChevronLeft className="h-5 w-5" />
          </Button>
          {flipped ? (
            <div className="grid flex-1 grid-cols-2 gap-2" role="group" aria-label="How did you do?">
              <Button variant="outline" size="lg" icon={<RotateCcw className="hidden h-4 w-4 sm:block" />} onClick={() => rate(false)} className="px-2">
                Still learning
              </Button>
              <Button variant="primary" size="lg" icon={<Check className="hidden h-4 w-4 sm:block" />} onClick={() => rate(true)} className="px-2">
                Got it
              </Button>
            </div>
          ) : (
            <Button size="lg" onClick={flip} className="flex-1">
              Show {back.label.toLowerCase()}
            </Button>
          )}
          <Button variant="outline" size="icon" onClick={() => go(1)} disabled={index >= order.length - 1} aria-label="Next card" className={cn('h-12 w-12 coarse:h-12 coarse:w-12', flipped && 'max-sm:hidden')}>
            <ChevronRight className="h-5 w-5" />
          </Button>
        </div>
      </StickyActions>

      <div className="mt-6 flex flex-wrap items-center justify-between gap-3 border-t border-border pt-4">
        {prefs.keyboardShortcuts ? (
          <p className="hidden flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted sm:flex">
            <span><Kbd>Space</Kbd> flip</span>
            <span><Kbd>←</Kbd> <Kbd>→</Kbd> navigate</span>
            <span><Kbd>1</Kbd> still learning</span>
            <span><Kbd>2</Kbd> got it</span>
            <span><Kbd>F</Kbd> mark</span>
            <span><Kbd>H</Kbd> hint</span>
          </p>
        ) : (
          <span />
        )}
        <Button variant="ghost" size="sm" onClick={() => finishWith(assess)}>
          Finish session
        </Button>
      </div>
    </div>
  );
}
