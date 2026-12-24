import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Modal } from '../components/ui';
import { Icon } from '../components/DesignIcon';
import type { IconName } from '../components/DesignIcon';
import { TransactionForm } from '../pages';

/** The centre button on phones. FamFin has no transfers; savings go to a goal. */
export function QuickAdd({
  hid,
  role,
  notify,
  close,
}: {
  hid: string;
  role: string;
  notify: (s: string) => void;
  close: () => void;
}) {
  const navigate = useNavigate();
  const [type, setType] = useState<'expense' | 'income' | null>(null);
  if (type)
    return (
      <TransactionForm hid={hid} initial={null} startType={type} close={close} notify={notify} />
    );
  const canSave = role === 'owner' || role === 'administrator';
  const options: [string, IconName, () => void][] = [
    ['Expense', 'swap', () => setType('expense')],
    ['Income', 'coins', () => setType('income')],
    ...(canSave
      ? [
          [
            'Savings',
            'target',
            () => {
              close();
              navigate('/goals?add=1');
            },
          ] as [string, IconName, () => void],
        ]
      : []),
  ];
  return (
    <Modal title="Quick add" onClose={close}>
      {options.map(([label, icon, run]) => (
        <button key={label} type="button" className="menu-item" onClick={run}>
          <Icon name={icon} />
          {label}
        </button>
      ))}
    </Modal>
  );
}
