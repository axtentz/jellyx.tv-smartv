import { createUniqueId, type Component, type JSX } from 'solid-js';

export interface JellyxLogoMarkProps {
  readonly size?: number;
  readonly class?: string;
  readonly style?: JSX.CSSProperties;
  readonly ariaHidden?: boolean;
}

export const JELLYX_BRAND_RED = '#E01F39';
export const JELLYX_BRAND_GREY = '#8C96A3';

/**
 * Exact JellyX antenna brand mark matching `ic_logo.xml` / `jellyx-logo.svg`.
 * Generates a unique SVG gradient ID per mounted instance to avoid collisions.
 */
export const JellyxLogoMark: Component<JellyxLogoMarkProps> = (props) => {
  const gradId = `jxLogoGrad-${createUniqueId()}`;
  const size = () => props.size ?? 32;

  return (
    <svg
      class={props.class}
      width={size()}
      height={size()}
      viewBox="0 0 100 100"
      fill="none"
      style={props.style}
      aria-hidden={props.ariaHidden !== false}
    >
      <defs>
        <linearGradient
          id={gradId}
          gradientUnits="userSpaceOnUse"
          x1="30.22"
          y1="45.71"
          x2="81.6"
          y2="75.38"
        >
          <stop offset="0%" stop-color={JELLYX_BRAND_RED} />
          <stop offset="100%" stop-color={JELLYX_BRAND_GREY} />
        </linearGradient>
      </defs>
      <g transform="translate(10,20) scale(0.80,0.80)">
        <path
          d="m59.96,54.04 l3.38,-5.85c0.47,-0.81 -0.75,-1.52 -1.22,-0.7l-3.42,5.93c-2.62,-1.19 -5.56,-1.86 -8.69,-1.86 -3.14,0 -6.08,0.67 -8.69,1.86l-3.42,-5.93c-0.47,-0.81 -1.69,-0.11 -1.22,0.7l3.38,5.86c-5.8,3.16 -9.78,9.03 -10.36,15.98l40.62,0c-0.58,-6.94 -4.55,-12.82 -10.36,-15.98m-9.95,-54.04c-13.24,0 -55.83,77.23 -49.34,90.28 6.49,13.04 92.25,12.89 98.68,0 6.43,-12.89 -36.1,-90.28 -49.34,-90.28zM82.35,78.97c-4.21,8.45 -60.41,8.55 -64.66,0 -4.25,-8.55 23.66,-59.16 32.32,-59.16 8.66,0 36.55,50.69 32.34,59.16z"
          fill={`url(#${gradId})`}
          fill-rule="nonzero"
        />
      </g>
      <path
        d="M50,20 L35,4 M50,20 L65,4"
        fill="none"
        stroke={JELLYX_BRAND_RED}
        stroke-width="4.6"
        stroke-linecap="round"
      />
      <circle cx="50" cy="16.5" r="3.5" fill={JELLYX_BRAND_RED} />
    </svg>
  );
};
