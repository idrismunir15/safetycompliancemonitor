/** Color Scheme Preference Manager (follows system default + explicit override) */

const STORAGE_KEY = 'color-scheme';
const mqDark = window.matchMedia('(prefers-color-scheme: dark)');

function getMeta() {
  return document.querySelector('meta[name="color-scheme"]');
}

export function getStoredTheme() {
  try {
    const val = localStorage.getItem(STORAGE_KEY);
    return val === 'light' || val === 'dark' ? val : null;
  } catch {
    return null;
  }
}

export function getSystemTheme() {
  return mqDark.matches ? 'dark' : 'light';
}

export function getRenderedTheme() {
  return getStoredTheme() || getSystemTheme();
}

function applyMeta(stored) {
  const meta = getMeta();
  if (meta) {
    meta.content = stored || 'light dark';
  }
}

function emitChange() {
  window.dispatchEvent(
    new CustomEvent('aegis:theme-change', {
      detail: {
        stored: getStoredTheme(),
        rendered: getRenderedTheme(),
        system: getSystemTheme(),
      },
    }),
  );
}

/** Set preference to 'light' | 'dark' | 'system' */
export function setThemePreference(mode) {
  const nextStored = mode === 'light' || mode === 'dark' ? mode : null;
  try {
    if (nextStored) {
      localStorage.setItem(STORAGE_KEY, nextStored);
    } else {
      localStorage.removeItem(STORAGE_KEY);
    }
  } catch {
    // Still apply visually even when storage is blocked
  }
  applyMeta(nextStored);
  emitChange();
  return getRenderedTheme();
}

/**
 * Two-state header toggle: switches to the opposite of what is currently rendered.
 * If the target matches the OS preference, removes the stored override so the site
 * tracks the system again. Stored overrides are never cleared retroactively.
 */
export function toggleTwoStateTheme() {
  const target = getRenderedTheme() === 'dark' ? 'light' : 'dark';
  if (target === getSystemTheme()) {
    return setThemePreference('system');
  }
  return setThemePreference(target);
}

/** Sync cross-tab storage changes and system preference label updates */
export function initThemeSync() {
  applyMeta(getStoredTheme());

  window.addEventListener('storage', (e) => {
    if (e.key === STORAGE_KEY || e.key === null) {
      applyMeta(getStoredTheme());
      emitChange();
    }
  });

  const handleSystemChange = () => {
    emitChange();
  };
  if (typeof mqDark.addEventListener === 'function') {
    mqDark.addEventListener('change', handleSystemChange);
  }
}
