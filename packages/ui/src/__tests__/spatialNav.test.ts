import { describe, expect, it, vi } from 'vitest';
import { SpatialNavigationEngine } from '../spatial/spatialNav';

describe('SpatialNavigationEngine', () => {
  it('navigates geometrically in all 4 directions (UP/DOWN/LEFT/RIGHT)', () => {
    const nav = new SpatialNavigationEngine();

    // 2x2 grid (same group):
    // [a1] [a2]
    // [b1] [b2]
    nav.register({ id: 'a1', group: 'grid', rect: { left: 0, top: 0, width: 100, height: 100 } });
    nav.register({ id: 'a2', group: 'grid', rect: { left: 120, top: 0, width: 100, height: 100 } });
    nav.register({ id: 'b1', group: 'grid', rect: { left: 0, top: 140, width: 100, height: 100 } });
    nav.register({ id: 'b2', group: 'grid', rect: { left: 120, top: 140, width: 100, height: 100 } });

    expect(nav.focusById('a1')).toBe(true);
    expect(nav.move('RIGHT')).toBe('a2');
    expect(nav.move('DOWN')).toBe('b2');
    expect(nav.move('LEFT')).toBe('b1');
    expect(nav.move('UP')).toBe('a1');
  });

  it('skips disabled focusables during directional movement', () => {
    const nav = new SpatialNavigationEngine();
    nav.register({ id: 'c1', group: 'row', rect: { left: 0, top: 0, width: 100, height: 60 } });
    nav.register({
      id: 'c2',
      group: 'row',
      rect: { left: 120, top: 0, width: 100, height: 60 },
      disabled: true,
    });
    nav.register({ id: 'c3', group: 'row', rect: { left: 240, top: 0, width: 100, height: 60 } });

    nav.focusById('c1');
    expect(nav.move('RIGHT')).toBe('c3');
    expect(nav.move('LEFT')).toBe('c1');
  });

  it('remembers last focused item per group when crossing rows or panels', () => {
    const nav = new SpatialNavigationEngine();

    nav.register({ id: 'top-1', group: 'row-top', rect: { left: 0, top: 0, width: 100, height: 80 } });
    nav.register({ id: 'top-2', group: 'row-top', rect: { left: 120, top: 0, width: 100, height: 80 } });
    nav.register({ id: 'top-3', group: 'row-top', rect: { left: 240, top: 0, width: 100, height: 80 } });

    nav.register({ id: 'bot-1', group: 'row-bot', rect: { left: 0, top: 120, width: 100, height: 80 } });
    nav.register({ id: 'bot-2', group: 'row-bot', rect: { left: 120, top: 120, width: 100, height: 80 } });
    nav.register({ id: 'bot-3', group: 'row-bot', rect: { left: 240, top: 120, width: 100, height: 80 } });

    // Focus top-3, then move down -> lands on bot-3
    nav.focusById('top-3');
    expect(nav.move('DOWN')).toBe('bot-3');
    // Move left inside row-bot to bot-1 (remembered for row-bot)
    expect(nav.move('LEFT')).toBe('bot-2');
    expect(nav.move('LEFT')).toBe('bot-1');
    expect(nav.getGroupLastFocused('row-bot')).toBe('bot-1');

    // Move UP into row-top -> restores remembered top-3!
    expect(nav.move('UP')).toBe('top-3');
    // Move DOWN back into row-bot -> restores remembered bot-1!
    expect(nav.move('DOWN')).toBe('bot-1');

    // Explicit focusGroup restores remembered item
    expect(nav.focusGroup('row-top')).toBe(true);
    expect(nav.getFocusedId()).toBe('top-3');
  });

  it('enforces strict non-evadible focus trap for ConcurrentScreenAlertModal and restores focus on pop', () => {
    const nav = new SpatialNavigationEngine();

    nav.register({ id: 'player-pause', group: 'player-osd', rect: { left: 50, top: 500, width: 120, height: 50 } });
    nav.register({ id: 'player-exit', group: 'player-osd', rect: { left: 200, top: 500, width: 120, height: 50 } });
    nav.register({
      id: 'concurrent-alert-confirm-btn',
      group: 'concurrent-alert-modal',
      rect: { left: 400, top: 300, width: 260, height: 50 },
    });

    nav.focusById('player-pause');
    expect(nav.getFocusedId()).toBe('player-pause');

    const release = nav.pushFocusTrap({
      trapId: 'concurrent-screen-alert-trap',
      ids: ['concurrent-alert-confirm-btn'],
      initialFocusId: 'concurrent-alert-confirm-btn',
      allowEscape: false,
      restoreFocusOnExit: true,
    });

    expect(nav.hasActiveTrap()).toBe(true);
    expect(nav.isCurrentTrapEscapeAllowed()).toBe(false);
    expect(nav.getFocusedId()).toBe('concurrent-alert-confirm-btn');

    // Attempting to move in any direction cannot escape the modal button
    expect(nav.move('LEFT')).toBe('concurrent-alert-confirm-btn');
    expect(nav.move('UP')).toBe('concurrent-alert-confirm-btn');
    expect(nav.move('DOWN')).toBe('concurrent-alert-confirm-btn');

    // Attempting to focus an outside element via Magic Remote or code is blocked
    expect(nav.focusById('player-exit')).toBe(false);
    expect(nav.getFocusedId()).toBe('concurrent-alert-confirm-btn');

    // Releasing the trap restores focus to the previous element
    release();
    expect(nav.hasActiveTrap()).toBe(false);
    expect(nav.getFocusedId()).toBe('player-pause');
  });

  it('synchronizes focus and selection for Magic Remote pointer & D-pad SELECT', () => {
    const nav = new SpatialNavigationEngine();
    const onFocusA = vi.fn();
    const onBlurA = vi.fn();
    const onSelectB = vi.fn();
    const listener = vi.fn();

    nav.subscribe(listener);

    nav.register({
      id: 'item-a',
      group: 'home',
      rect: { left: 0, top: 0, width: 100, height: 100 },
      onFocus: onFocusA,
      onBlur: onBlurA,
    });
    nav.register({
      id: 'item-b',
      group: 'home',
      rect: { left: 150, top: 0, width: 100, height: 100 },
      onSelect: onSelectB,
    });

    // Magic Remote hover calls focusById
    expect(nav.focusById('item-a', { syncDom: false })).toBe(true);
    expect(onFocusA).toHaveBeenCalledTimes(1);
    expect(listener).toHaveBeenLastCalledWith('item-a');

    // Magic Remote moves hover to item-b
    expect(nav.focusById('item-b', { syncDom: false })).toBe(true);
    expect(onBlurA).toHaveBeenCalledTimes(1);
    expect(listener).toHaveBeenLastCalledWith('item-b');

    // Pressing D-pad SELECT triggers onSelect of item-b
    expect(nav.activateCurrent()).toBe(true);
    expect(onSelectB).toHaveBeenCalledTimes(1);
  });

  it('does not call DOM focus() on <input>/<textarea> during focusById/move, and focuses only on activateCurrent()', () => {
    const nav = new SpatialNavigationEngine();
    const inputFocus = vi.fn();
    const inputBlur = vi.fn();
    const onInputSelect = vi.fn();
    const textareaFocus = vi.fn();
    const textareaBlur = vi.fn();
    const btnFocus = vi.fn();

    nav.register({
      id: 'btn-top',
      group: 'form',
      rect: { left: 0, top: 0, width: 200, height: 50 },
      element: { tagName: 'BUTTON', focus: btnFocus },
    });
    nav.register({
      id: 'username-input',
      group: 'form',
      rect: { left: 0, top: 70, width: 200, height: 50 },
      element: { tagName: 'INPUT', focus: inputFocus, blur: inputBlur },
      onSelect: onInputSelect,
    });
    nav.register({
      id: 'notes-textarea',
      group: 'form',
      rect: { left: 0, top: 140, width: 200, height: 80 },
      element: { tagName: 'TEXTAREA', focus: textareaFocus, blur: textareaBlur },
    });

    // Focusing a regular button calls DOM focus()
    expect(nav.focusById('btn-top')).toBe(true);
    expect(btnFocus).toHaveBeenCalledTimes(1);

    // Moving via D-pad onto <input> updates spatial focus without calling DOM focus()
    expect(nav.move('DOWN')).toBe('username-input');
    expect(nav.getFocusedId()).toBe('username-input');
    expect(inputFocus).not.toHaveBeenCalled();

    // Direct focusById on <textarea> blurs previous <input> and avoids DOM focus() on <textarea>
    expect(nav.focusById('notes-textarea')).toBe(true);
    expect(inputBlur).toHaveBeenCalledTimes(1);
    expect(textareaFocus).not.toHaveBeenCalled();

    // SELECT / activateCurrent() focuses the <textarea> DOM element
    expect(nav.activateCurrent()).toBe(true);
    expect(textareaFocus).toHaveBeenCalledTimes(1);

    // Moving back UP blurs the previous <textarea> and does not focus <input>
    expect(nav.move('UP')).toBe('username-input');
    expect(textareaBlur).toHaveBeenCalledTimes(1);
    expect(inputFocus).not.toHaveBeenCalled();

    // SELECT / activateCurrent() on <input> focuses DOM element and triggers onSelect
    expect(nav.activateCurrent()).toBe(true);
    expect(inputFocus).toHaveBeenCalledTimes(1);
    expect(onInputSelect).toHaveBeenCalledTimes(1);

    // Moving back to button blurs the <input>
    expect(nav.move('UP')).toBe('btn-top');
    expect(inputBlur).toHaveBeenCalledTimes(2);
    expect(btnFocus).toHaveBeenCalledTimes(2);
  });
});
