import type { Component } from 'solid-js';

export interface JellyxLoadingLogoProps {
  readonly size?: number;
  readonly label?: string;
}

/**
 * Unified GPU-accelerated rotating Jellyx SVG spinner (`translate3d` + `rotate3d`).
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
      <svg
        class="jx-spinner"
        width={size()}
        height={size()}
        viewBox="0 0 64 64"
        fill="none"
      >
        <circle
          cx="32"
          cy="32"
          r="26"
          stroke="var(--jx-outline-variant)"
          stroke-width="5"
        />
        <path
          d="M32 6 A26 26 0 0 1 58 32"
          stroke="var(--jx-primary)"
          stroke-width="5"
          stroke-linecap="round"
        />
        <polygon points="26,22 44,32 26,42" fill="var(--jx-primary)" />
      </svg>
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
