import { Icon } from './DesignIcon';
import type { IconName } from './DesignIcon';

const TONES = ['', 'green', 'amber', 'purple', 'red'];
const ICONS: [RegExp, IconName][] = [
  [/food|grocer|dining/i, 'coins'],
  [/rent|hous|home/i, 'home'],
  [/transport|fuel|travel/i, 'swap'],
  [/school|educat|fee/i, 'users'],
  [/health|medic/i, 'shield'],
  [/util|electric|water|internet/i, 'alert'],
  [/salary|income|business/i, 'wallet'],
  [/saving/i, 'target'],
];

/** Stable icon and colour per category name. Decorative: the name is always shown beside it. */
export function CategoryTile({ name }: { name: string }) {
  const icon = ICONS.find(([pattern]) => pattern.test(name))?.[1] ?? 'card';
  const tone = TONES[[...name].reduce((sum, c) => sum + c.charCodeAt(0), 0) % TONES.length];
  return (
    <span className={`tile ${tone}`} aria-hidden="true">
      <Icon name={icon} />
    </span>
  );
}
