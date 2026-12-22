import { flip, FloatingPortal, offset, shift, useFloating } from '@floating-ui/react';
import { EllipsisIcon } from 'lucide-react';
import React, { useCallback, useRef, useState } from 'react';

import { useDismiss } from '../../helpers/use-dismiss';
import '../ContextMenu/ContextMenu.css';
import { contextMenuIcons } from '../ContextMenu/context-menu-icons';

interface ConditionMenuProps {
  onBlacklist: () => void;
}

/** The "⋯" menu of a condition row. Portalled, because the list of rows clips its overflow. */
export function ConditionMenu({ onBlacklist }: ConditionMenuProps) {
  const [isOpen, setIsOpen] = useState(false);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const close = useCallback(() => setIsOpen(false), []);
  useDismiss(isOpen, close, [triggerRef, menuRef]);

  const { refs, floatingStyles } = useFloating({
    open: isOpen,
    placement: 'bottom-end',
    middleware: [offset(4), flip(), shift({ padding: 8 })],
  });

  return (
    <div
      onKeyDown={(evt) => {
        // Escape should only close this menu, not also the modal the row is in.
        if (isOpen && evt.key === 'Escape') {
          evt.stopPropagation();
          close();
        }
      }}
    >
      <button
        ref={(node) => {
          triggerRef.current = node;
          refs.setReference(node);
        }}
        type="button"
        className="c-auto-tag-condition__menu"
        title="More actions"
        aria-label="More actions"
        aria-haspopup="menu"
        aria-expanded={isOpen}
        onClick={() => setIsOpen((prev) => !prev)}
      >
        <EllipsisIcon size={15} />
      </button>
      {isOpen && (
        <FloatingPortal>
          <div
            ref={(node) => {
              menuRef.current = node;
              refs.setFloating(node);
            }}
            role="menu"
            className="c-context-menu"
            style={floatingStyles}
          >
            <button
              type="button"
              role="menuitem"
              className="c-context-menu__item"
              onClick={() => {
                close();
                onBlacklist();
              }}
            >
              <span className="c-context-menu__icon">{contextMenuIcons.blacklist}</span>
              Blacklist entry
            </button>
          </div>
        </FloatingPortal>
      )}
    </div>
  );
}
