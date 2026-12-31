import type { Component } from 'solid-js';
import { JellyxLogoMark } from './JellyxLogoMark';

export interface JellyxLoadingLogoProps {
  readonly size?: number;
  readonly label?: string;
}

/**
 * Unified GPU-accelerated rotating translucent JellyX antenna spinner.
 */
export const JellyxLoadingLogo: Component<JellyxLoadingLogoProps> = (props) => {
  const size = () => props.size ?? 44;

  return (
    <div
      style={{
        display: 'inline-flex',
        'align-items': 'center',
        'justify-content': 'center',
      }}
      role="status"
      aria-label={props.label ?? 'Cargando'}
    >
      <JellyxLogoMark
        size={size()}
        class="jx-spinner-antenna"
        style={{ opacity: '0.72' }}
      />
      {props.label ? (
        <span
          style={{
            'margin-left': '12px',
            'font-size': '15px',
            'font-weight': '600',
            color: 'var(--jx-on-surface-variant)',
          }}
        >
          {props.label}
        </span>
      ) : null}
    </div>
  );
};
