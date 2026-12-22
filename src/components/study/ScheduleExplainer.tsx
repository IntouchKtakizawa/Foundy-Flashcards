import { CalendarClock } from 'lucide-react';
import { Disclosure } from '@/components/ui/misc';
import { usePreferences } from '@/state/preferences';

export function ScheduleExplainer() {
  const { prefs } = usePreferences();
  return (
    <Disclosure summary="How review dates are chosen" icon={<CalendarClock className="h-4 w-4" aria-hidden />}>
      <ul className="list-disc space-y-1.5 pl-5 text-sm text-muted">
        <li>Spaced repetition uses the FSRS algorithm. From your past grades it estimates how likely you are to remember each card.</li>
        <li>A card comes back around the time that estimate falls to your target of {Math.round(prefs.desiredRetention * 100)}%. It is an estimate, not a promise.</li>
        <li>"Again" brings a card back soon. "Hard", "Good" and "Easy" usually wait progressively longer.</li>
        <li>Long intervals are varied slightly so cards learned together do not all return on the same day.</li>
        <li>Only spaced repetition changes review dates. Other study modes never do.</li>
        <li>Up to {prefs.newCardsPerDay} new cards are introduced per day. You can change both numbers in Settings.</li>
      </ul>
    </Disclosure>
  );
}
