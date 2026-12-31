import { onCleanup, onMount, type Component } from 'solid-js';
import { defaultSpatialNav, type SpatialNavigationEngine } from '../spatial/spatialNav';
import { useSpatialFocusable } from '../spatial/useSpatialFocusable';
import { IconAlertCircle } from './JellyxIcons';

export interface ConcurrentScreenAlertModalProps {
  readonly header: string;
  readonly message: string;
  readonly isBlocking: boolean;
  readonly nav?: SpatialNavigationEngine;
  readonly onConfirm: () => void;
}

const CONFIRM_BTN_ID = 'concurrent-alert-confirm-btn';
const TRAP_ID = 'concurrent-screen-alert-trap';

/**
 * Non-evadible amber modal matching `ConcurrentScreenAlertDialog.kt` in Jellyx v0.1.7.
 * Activates a strict focus trap that blocks `Back` navigation and displays the exact
 * server message with a single confirm action ("Entendido · Salir").
 */
export const ConcurrentScreenAlertModal: Component<ConcurrentScreenAlertModalProps> = (
  props,
) => {
  const engine = props.nav ?? defaultSpatialNav;

  const confirmBtn = useSpatialFocusable({
    id: CONFIRM_BTN_ID,
    group: 'concurrent-alert-modal',
    nav: engine,
    onSelect: () => props.onConfirm(),
  });

  onMount(() => {
    const releaseTrap = engine.pushFocusTrap({
      trapId: TRAP_ID,
      ids: [CONFIRM_BTN_ID],
      initialFocusId: CONFIRM_BTN_ID,
      allowEscape: !props.isBlocking,
      restoreFocusOnExit: true,
    });

    onCleanup(() => {
      releaseTrap();
    });
  });

  const confirmLabel = () =>
    props.isBlocking ? 'Entendido · Salir' : 'Entendido';

  const badgeLabel = () =>
    props.isBlocking
      ? 'ADVERTENCIA · LÍMITE DE PANTALLAS'
      : 'AVISO DEL SERVIDOR';

  const resolvedHeader = () =>
    props.header.trim().length > 0
      ? props.header
      : 'Límite de pantallas alcanzado';

  const resolvedMessage = () =>
    props.message.trim().length > 0
      ? props.message
      : 'Se detectó otra pantalla activa en tu cuenta. La reproducción se ha bloqueado.';

  return (
    <div
      class="jx-modal-backdrop"
      role="alertdialog"
      aria-modal="true"
      aria-labelledby="jx-concurrent-title"
      aria-describedby="jx-concurrent-msg"
    >
      <div class="jx-modal jx-modal--amber">
        <div style={{ display: 'flex', 'align-items': 'center', 'margin-bottom': '14px' }}>
          <span
            style={{
              display: 'inline-flex',
              'align-items': 'center',
              'margin-right': '10px',
              color: '#FBBF24',
            }}
          >
            <IconAlertCircle size={22} />
          </span>
          <span class="jx-amber-badge">{badgeLabel()}</span>
        </div>

        <h2
          id="jx-concurrent-title"
          style={{
            margin: '0 0 10px 0',
            'font-size': '22px',
            'font-weight': '800',
            color: '#FDE68A',
          }}
        >
          {resolvedHeader()}
        </h2>

        <p
          id="jx-concurrent-msg"
          style={{
            margin: '0 0 22px 0',
            'font-size': '16px',
            'line-height': '1.45',
            color: '#F8FAFC',
          }}
        >
          {resolvedMessage()}
        </p>

        <button
          ref={confirmBtn.setRef}
          type="button"
          class={`jx-btn jx-btn--amber ${
            confirmBtn.isFocused() ? 'jx-btn--focused' : ''
          }`}
          style={{ width: '100%' }}
          onMouseEnter={confirmBtn.onMouseEnter}
          onClick={confirmBtn.onClick}
        >
          {confirmLabel()}
        </button>
      </div>
    </div>
  );
};
