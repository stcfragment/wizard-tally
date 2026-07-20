/** Wizard hat logo. The artwork itself lives in ../../icon.svg (the canonical
 * full icon — favicon.svg is the separate simplified small-size mark). */
import iconUrl from '../../icon.svg';

export function WizardLogo({ size = 32 }: { size?: number }) {
  return (
    <img
      src={iconUrl}
      width={size}
      height={size}
      alt=""
      aria-hidden
      style={{ display: 'block' }}
    />
  );
}
