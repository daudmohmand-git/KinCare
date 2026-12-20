export type TextSize = 'standard' | 'large' | 'xlarge';

export interface DisplayPrefs {
  textSize: TextSize;
  largeControls: boolean;
}

const TEXT_SIZE_KEY = 'kincare_text_size';
const LARGE_CONTROLS_KEY = 'kincare_large_controls';

export const DEFAULT_DISPLAY_PREFS: DisplayPrefs = {
  textSize: 'standard',
  largeControls: false,
};

function isTextSize(value: string | null): value is TextSize {
  return value === 'standard' || value === 'large' || value === 'xlarge';
}

export function readDisplayPrefs(): DisplayPrefs {
  if (typeof window === 'undefined') return DEFAULT_DISPLAY_PREFS;
  try {
    const rawSize = window.localStorage.getItem(TEXT_SIZE_KEY);
    const rawControls = window.localStorage.getItem(LARGE_CONTROLS_KEY);
    return {
      textSize: isTextSize(rawSize) ? rawSize : 'standard',
      largeControls: rawControls === '1',
    };
  } catch {
    return DEFAULT_DISPLAY_PREFS;
  }
}

export function applyDisplayPrefs(prefs: DisplayPrefs): void {
  if (typeof document === 'undefined') return;
  const root = document.documentElement;
  if (prefs.textSize === 'standard') {
    root.removeAttribute('data-text-size');
  } else {
    root.setAttribute('data-text-size', prefs.textSize);
  }
  if (prefs.largeControls) {
    root.setAttribute('data-large-controls', 'true');
  } else {
    root.removeAttribute('data-large-controls');
  }
}

export function saveDisplayPrefs(prefs: DisplayPrefs): void {
  applyDisplayPrefs(prefs);
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(TEXT_SIZE_KEY, prefs.textSize);
    window.localStorage.setItem(LARGE_CONTROLS_KEY, prefs.largeControls ? '1' : '0');
  } catch {
    // ignore storage errors
  }
}
