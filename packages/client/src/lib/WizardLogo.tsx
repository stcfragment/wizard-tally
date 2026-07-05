/** Wizard hat logo: swooping brim, drooping folded tip, buckle band, stars. Original artwork. */
import { useId } from 'react';

function starPath(cx: number, cy: number, r: number, rot: number): string {
  const points: string[] = [];
  for (let i = 0; i < 10; i++) {
    const radius = i % 2 === 0 ? r : r * 0.42;
    const angle = rot + (i * Math.PI) / 5;
    points.push(`${(cx + radius * Math.cos(angle)).toFixed(2)} ${(cy + radius * Math.sin(angle)).toFixed(2)}`);
  }
  return `M${points.join(' L')} Z`;
}

const CONE = `M18 39
  C20.5 27.5 25 15.5 29.5 8
  C31 5 33.5 3.6 36.5 4.4
  C42.5 6.2 48.5 10 51.5 16.5
  C52.3 18.3 51 19.6 49 19
  C45.5 17.8 42.8 15.6 41 12.8
  C42 20.5 44.3 29.5 46.5 39 Z`;

// One smooth swoosh — the pointed tips sit higher than the belly.
const BRIM = `M2 44
  C6 38.5 16 34.5 32 34.5
  C48 34.5 58 38.5 62 44
  C56 50.5 45 53.5 32 53.5
  C19 53.5 8 50.5 2 44 Z`;

const STARS = [
  starPath(28.5, 21.5, 4.8, -Math.PI / 2 + 0.3),
  starPath(40, 29, 3.4, -Math.PI / 2 - 0.4),
  starPath(38.5, 10.5, 2.5, -Math.PI / 2 + 0.9),
];

export function WizardLogo({ size = 32 }: { size?: number }) {
  const clipId = useId();
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 64 64"
      fill="none"
      aria-hidden
      style={{ display: 'block' }}
    >
      <defs>
        <clipPath id={clipId}>
          <path d={CONE} />
        </clipPath>
      </defs>
      <path d={BRIM} fill="#7c3aed" />
      <path d={CONE} fill="#8b5cf6" />
      {STARS.map((d) => (
        <path key={d} d={d} fill="#efeaff" />
      ))}
      {/* Ribbon clipped to the cone so its ends land exactly on the hat's edges. */}
      <rect x="14" y="32.8" width="36" height="6.6" fill="#4c1d95" clipPath={`url(#${clipId})`} />
      <rect x="28.9" y="33" width="7.2" height="6.2" rx="1.6" stroke="#efeaff" strokeWidth="1.8" />
    </svg>
  );
}
