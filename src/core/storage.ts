/**
 * Save persistence.
 *
 * Writes go through whichever store the platform actually has. On desktop and
 * in a browser that is `localStorage`; under Capacitor the Preferences plugin
 * is used instead, because iOS will evict a WKWebView's localStorage under
 * storage pressure and losing a player's hero to a cache purge is not
 * acceptable.
 *
 * Every read is defensive: a corrupt or truncated payload returns null so the
 * caller can start a fresh run, rather than throwing on launch.
 */

export interface SaveStore {
  get(key: string): Promise<string | null>;
  set(key: string, value: string): Promise<void>;
  remove(key: string): Promise<void>;
}

/** Capacitor's Preferences plugin, when the app is running inside a native shell. */
interface CapacitorPreferences {
  get(options: { key: string }): Promise<{ value: string | null }>;
  set(options: { key: string; value: string }): Promise<void>;
  remove(options: { key: string }): Promise<void>;
}

interface CapacitorGlobal {
  Capacitor?: { isNativePlatform?: () => boolean; Plugins?: { Preferences?: CapacitorPreferences } };
}

function nativePreferences(): CapacitorPreferences | null {
  const global = globalThis as unknown as CapacitorGlobal;
  const cap = global.Capacitor;
  if (!cap?.isNativePlatform?.()) return null;
  return cap.Plugins?.Preferences ?? null;
}

const memory = new Map<string, string>();

/** Last-resort store so the game still runs where storage is blocked. */
const memoryStore: SaveStore = {
  async get(key) {
    return memory.get(key) ?? null;
  },
  async set(key, value) {
    memory.set(key, value);
  },
  async remove(key) {
    memory.delete(key);
  },
};

function localStore(): SaveStore | null {
  try {
    const probe = '__aether_probe__';
    localStorage.setItem(probe, '1');
    localStorage.removeItem(probe);
  } catch {
    // Private browsing, a blocked third-party context, or disabled site data.
    return null;
  }
  return {
    async get(key) {
      try {
        return localStorage.getItem(key);
      } catch {
        return null;
      }
    },
    async set(key, value) {
      localStorage.setItem(key, value);
    },
    async remove(key) {
      localStorage.removeItem(key);
    },
  };
}

export function createStore(): SaveStore {
  const prefs = nativePreferences();
  if (prefs) {
    return {
      async get(key) {
        const { value } = await prefs.get({ key });
        return value;
      },
      set: (key, value) => prefs.set({ key, value }),
      remove: (key) => prefs.remove({ key }),
    };
  }
  return localStore() ?? memoryStore;
}

// --------------------------------------------------------------------------
// save codes
// --------------------------------------------------------------------------
/** Base64 of the JSON, for the export/import box in settings. */
export function encodeSave(data: unknown): string {
  const json = JSON.stringify(data);
  const bytes = new TextEncoder().encode(json);
  let binary = '';
  // Chunked so a large save cannot blow the argument limit of String.fromCharCode.
  for (let i = 0; i < bytes.length; i += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return btoa(binary);
}

export function decodeSave(code: string): unknown | null {
  try {
    const binary = atob(code.trim());
    const bytes = Uint8Array.from(binary, (c) => c.charCodeAt(0));
    return JSON.parse(new TextDecoder().decode(bytes));
  } catch {
    return null;
  }
}
