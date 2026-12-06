import type { KaSuggestionChips as KaChips } from '@/lib/ka/suggestions';
import { usableKaChips } from '@/lib/ka/usable-chips';
import { Chip, ChipRow } from '@/components/ui';
import styles from './AdForm.module.scss';

interface KaSuggestionChipsProps {
  ka: KaChips;
  /** Currently chosen category; the chip with the same id is highlighted. */
  category: string;
  disabled?: boolean;
  onPick: (id: string) => void;
  /** A chip that stops above a leaf opens the category picker at that level. */
  onOpenLevel: (level: string) => void;
}

// Kleinanzeigen's suggestions under the category field. A chip that ends on a catalog leaf sets the
// category; one that stops on a deeper level opens the picker there; one the catalog lacks is not shown.
export function KaSuggestionChips({ ka, category, disabled = false, onPick, onOpenLevel }: KaSuggestionChipsProps) {
  const usable = usableKaChips(ka.suggestions);
  if (usable.length === 0) return null;
  return (
    <ChipRow className={styles.kaChips}>
      <span className={styles.kaChipsLabel}>Kleinanzeigen schlägt vor:</span>
      {usable.map((s) => {
        const active = s.id !== null && s.id === category;
        return (
          <Chip
            key={`${s.id ?? 'none'}:${s.label}`}
            active={active}
            disabled={disabled}
            onClick={() => {
              if (s.id) onPick(s.id);
              else if (s.level) onOpenLevel(s.level);
            }}
          >
            {s.label}
          </Chip>
        );
      })}
    </ChipRow>
  );
}
