import { Show, onCleanup, onMount, type Component } from 'solid-js';
import type { AppUpdateInfo } from '@jellyx/core';
import { defaultSpatialNav, type SpatialNavigationEngine } from '../spatial/spatialNav';
import { useSpatialFocusable } from '../spatial/useSpatialFocusable';

export interface AppUpdateModalProps {
  readonly update: AppUpdateInfo;
  readonly isInstalling?: boolean;
  readonly progressPct?: number | null;
  readonly errorMessage?: string | null;
  readonly nav?: SpatialNavigationEngine;
  readonly onInstall: (info: AppUpdateInfo) => void;
  readonly onDismiss?: () => void;
}

const INSTALL_BTN_ID = 'app-update-install-btn';
const SKIP_BTN_ID = 'app-update-skip-btn';
const TRAP_ID = 'app-update-modal-trap';

export const AppUpdateModal: Component<AppUpdateModalProps> = (props) => {
  const engine = props.nav ?? defaultSpatialNav;

  const installBtn = useSpatialFocusable({
    id: INSTALL_BTN_ID,
    group: 'app-update-modal',
    nav: engine,
    disabled: () => props.isInstalling === true,
    onSelect: () => props.onInstall(props.update),
  });

  const skipBtn = useSpatialFocusable({
    id: SKIP_BTN_ID,
    group: 'app-update-modal',
    nav: engine,
    disabled: () => props.update.mandatory || props.isInstalling === true,
    onSelect: () => {
      if (!props.update.mandatory) {
        props.onDismiss?.();
      }
    },
  });

  const clampedProgress = (): number | null => {
    const val = props.progressPct;
    if (typeof val !== 'number' || !Number.isFinite(val)) return null;
    return Math.max(0, Math.min(100, Math.round(val)));
  };

  onMount(() => {
    const ids = props.update.mandatory
      ? [INSTALL_BTN_ID]
      : [INSTALL_BTN_ID, SKIP_BTN_ID];
    const releaseTrap = engine.pushFocusTrap({
      trapId: TRAP_ID,
      ids,
      initialFocusId: INSTALL_BTN_ID,
      allowEscape: !props.update.mandatory,
      restoreFocusOnExit: true,
    });

    onCleanup(() => {
      releaseTrap();
    });
  });

  return (
    <div
      class="jx-modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="Actualización disponible"
    >
      <div class="jx-modal">
        <div
          style={{
            display: 'flex',
            'align-items': 'center',
            'justify-content': 'space-between',
            'margin-bottom': '12px',
          }}
        >
          <span
            style={{
              'font-size': '13px',
              'font-weight': '800',
              color: 'var(--jx-primary)',
              'letter-spacing': '0.05em',
            }}
          >
            ACTUALIZACIÓN OTA DISPONIBLE
          </span>
          <Show when={props.update.mandatory}>
            <span
              style={{
                padding: '4px 10px',
                'border-radius': '6px',
                'background-color': 'rgba(239, 68, 68, 0.2)',
                border: '1px solid #EF4444',
                color: '#FCA5A5',
                'font-size': '11px',
                'font-weight': '800',
              }}
            >
              OBLIGATORIA
            </span>
          </Show>
        </div>

        <h2 style={{ margin: '0 0 8px 0', 'font-size': '24px', 'font-weight': '800' }}>
          Jellyx.tv v{props.update.versionName}
          {props.update.versionCode > 0 ? ` (${props.update.versionCode})` : ''}
        </h2>

        <div
          style={{
            padding: '12px',
            'border-radius': '10px',
            'background-color': 'var(--jx-surface-container-low)',
            border: '1px solid var(--jx-outline-variant)',
            'max-height': '180px',
            'overflow-y': 'auto',
            'font-size': '14px',
            color: 'var(--jx-on-surface-variant)',
            'white-space': 'pre-wrap',
            'margin-bottom': '14px',
          }}
        >
          {props.update.releaseNotes || 'Mejoras de rendimiento y estabilidad para Smart TV.'}
        </div>

        <Show when={props.update.sha256}>
          {(sha) => (
            <div
              style={{
                'font-family': 'monospace',
                'font-size': '12px',
                color: 'var(--jx-on-surface-variant)',
                'word-break': 'break-all',
                'margin-bottom': '14px',
              }}
            >
              SHA-256: {sha()}
            </div>
          )}
        </Show>

        <Show when={props.errorMessage && props.errorMessage.trim().length > 0}>
          <div
            role="alert"
            style={{
              padding: '10px 12px',
              'border-radius': '10px',
              'background-color': 'rgba(239, 68, 68, 0.16)',
              border: '1px solid #EF4444',
              color: '#FCA5A5',
              'font-size': '13px',
              'font-weight': '600',
              'margin-bottom': '14px',
            }}
          >
            {props.errorMessage}
          </div>
        </Show>

        <Show when={clampedProgress() !== null}>
          <div style={{ 'margin-bottom': '14px' }}>
            <div
              style={{
                display: 'flex',
                'justify-content': 'space-between',
                'font-size': '12px',
                'font-weight': '700',
                color: 'var(--jx-on-surface-variant)',
                'margin-bottom': '6px',
              }}
            >
              <span>Descargando paquete OTA...</span>
              <span>{clampedProgress()}%</span>
            </div>
            <div
              role="progressbar"
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={clampedProgress() ?? 0}
              style={{
                width: '100%',
                height: '8px',
                'border-radius': '999px',
                'background-color': 'var(--jx-outline-variant)',
                overflow: 'hidden',
              }}
            >
              <div
                style={{
                  width: `${clampedProgress() ?? 0}%`,
                  height: '100%',
                  'background-color': 'var(--jx-primary)',
                  transition: 'width 140ms ease',
                }}
              />
            </div>
          </div>
        </Show>

        <div style={{ display: 'flex', 'align-items': 'center' }}>
          <button
            ref={installBtn.setRef}
            type="button"
            class={`jx-btn jx-btn--primary ${installBtn.isFocused() ? 'jx-btn--focused' : ''
              }`}
            style={{ flex: 1 }}
            onMouseEnter={installBtn.onMouseEnter}
            onClick={installBtn.onClick}
          >
            {props.isInstalling
              ? clampedProgress() !== null
                ? `Descargando... ${clampedProgress()}%`
                : 'Descargando...'
              : 'Instalar actualización'}
          </button>

          <Show when={!props.update.mandatory}>
            <button
              ref={skipBtn.setRef}
              type="button"
              class={`jx-btn ${skipBtn.isFocused() ? 'jx-btn--focused' : ''}`}
              style={{ 'margin-left': '12px' }}
              onMouseEnter={skipBtn.onMouseEnter}
              onClick={skipBtn.onClick}
            >
              Omitir
            </button>
          </Show>
        </div>
      </div>
    </div>
  );
};
