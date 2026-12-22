import { restoreTrash, TRASH_DAYS } from '@/db/trash';
import type { useToast } from '@/state/toast';

export const RECOVERABLE = `It moves to Recently deleted on this device, where you can restore it for ${TRASH_DAYS} days.`;

/** "Deleted" toast with an Undo button backed by Recently deleted. */
export function toastDeleted(toast: ReturnType<typeof useToast>, title: string, trashId: string | null) {
  toast.success(
    title,
    trashId ? 'You can also restore it later from Recently deleted.' : undefined,
    trashId
      ? {
          label: 'Undo',
          onClick: () => {
            restoreTrash(trashId).then(
              () => toast.success('Restored'),
              (e: Error) => toast.error('Could not restore', e.message),
            );
          },
        }
      : undefined,
  );
}
