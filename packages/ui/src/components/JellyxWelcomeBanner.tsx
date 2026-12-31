import { Show, type Component } from 'solid-js';
import { JellyxLogoMark } from './JellyxLogoMark';

export interface JellyxWelcomeBannerProps {
  readonly serverName?: string;
  readonly logoSize?: number;
  readonly subtitle?: string;
}

/**
 * Welcome branding banner matching `JellyxWelcomeBanner.kt`:
 * `JellyxLogoMark` + `JellyX.tv` wordmark + tagline.
 */
export const JellyxWelcomeBanner: Component<JellyxWelcomeBannerProps> = (props) => {
  return (
    <div
      class="jx-welcome-banner"
      style={{
        display: 'flex',
        'align-items': 'center',
      }}
    >
      <JellyxLogoMark size={props.logoSize ?? 48} />
      <div style={{ 'margin-left': '14px' }}>
        <h1
          style={{
            margin: 0,
            'font-size': '30px',
            'font-weight': '900',
            'line-height': '1.1',
            'letter-spacing': '0.01em',
            color: 'var(--jx-on-bg)',
          }}
        >
          JellyX<span style={{ color: 'var(--jx-primary)' }}>.tv</span>
        </h1>
        <div
          style={{
            'margin-top': '4px',
            'font-size': '14px',
            'font-weight': '500',
            color: 'var(--jx-on-surface-variant)',
          }}
        >
          {props.subtitle ?? 'Tu cine privado y TV en vivo'}
        </div>
        <Show when={props.serverName}>
          {(name) => (
            <div
              style={{
                'margin-top': '2px',
                'font-size': '12px',
                color: 'var(--jx-on-surface-variant)',
                opacity: '0.85',
              }}
            >
              Servidor activo: <strong>{name()}</strong>
            </div>
          )}
        </Show>
      </div>
    </div>
  );
};
