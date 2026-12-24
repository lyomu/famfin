import { useEffect, useState } from 'react';
import type { ReactNode } from 'react';
import { useLocation } from 'react-router-dom';
import { Icon } from './DesignIcon';
import { Modal } from './ui';

/** Sidebar that becomes a drawer below 1050px. Closes on navigation and Escape. */
export function useDrawer() {
  const [open, setOpen] = useState(false);
  const { pathname } = useLocation();
  useEffect(() => setOpen(false), [pathname]);
  useEffect(() => {
    if (!open) return;
    const key = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    document.addEventListener('keydown', key);
    return () => document.removeEventListener('keydown', key);
  }, [open]);
  return {
    open,
    toggle: () => setOpen((v) => !v),
    scrim: open && (
      <button className="scrim" aria-label="Close menu" onClick={() => setOpen(false)} />
    ),
    button: (
      <button
        type="button"
        className="icon-button menu-toggle"
        aria-label="Open menu"
        aria-expanded={open}
        onClick={() => setOpen(true)}
      >
        <Icon name="menu" />
      </button>
    ),
  };
}

export function LogoutDialog({
  onClose,
  onConfirm,
  children,
}: {
  onClose: () => void;
  onConfirm: () => void;
  children?: ReactNode;
}) {
  return (
    <Modal title="Log out?" onClose={onClose} initialFocus="[data-cancel]">
      <p>{children ?? 'You will need your password to sign in again.'}</p>
      <div className="modalactions">
        <button className="btn secondary" data-cancel onClick={onClose}>
          Cancel
        </button>
        <button className="btn danger" onClick={onConfirm}>
          Log out
        </button>
      </div>
    </Modal>
  );
}
