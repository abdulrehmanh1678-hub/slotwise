/** The owner picks any accent color, so readable text on top of it has to be worked out. */
type Rgb = [number, number, number];

const parse = (hex: string): Rgb => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)) as Rgb;
const format = (rgb: Rgb) => '#' + rgb.map((c) => Math.round(c).toString(16).padStart(2, '0')).join('');

function luminance(hex: string): number {
  const [r, g, b] = parse(hex).map((c) => {
    const v = c / 255;
    return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  }) as Rgb;
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** WCAG contrast ratio, from 1 to 21. */
export function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (hi + 0.05) / (lo + 0.05);
}

const mix = (a: string, b: string, share: number): string => {
  const [x, y] = [parse(a), parse(b)];
  return format(x.map((c, i) => c + (y[i]! - c) * share) as Rgb);
};

/** Black or white, whichever reads better on `background`. */
export const textOn = (background: string): string =>
  contrast(background, '#ffffff') >= contrast(background, '#101615') ? '#ffffff' : '#101615';

/** `color`, moved toward black or white only as far as it needs to be readable on `surface`. */
export function readableOn(color: string, surface: string): string {
  const toward = luminance(surface) > 0.5 ? '#000000' : '#ffffff';
  for (let share = 0; share < 1; share += 0.05) {
    const candidate = mix(color, toward, share);
    if (contrast(candidate, surface) >= 4.6) return candidate;
  }
  return toward;
}

export function applyAccent(accent: string): void {
  const style = document.documentElement.style;
  style.setProperty('--accent', accent);
  style.setProperty('--on-accent', textOn(accent));
  style.setProperty('--accent-text-light', readableOn(accent, '#f3f6f5'));
  style.setProperty('--accent-text-dark', readableOn(accent, '#22302d'));
}
