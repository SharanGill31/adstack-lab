/** Where the TC string is persisted. Injectable so tests need no browser storage. */
export interface ConsentStorage {
  read(): string | null;
  write(tcString: string): void;
  clear(): void;
}

const KEY = "adstack.tcf";
const COOKIE = "euconsent-v2";
/** 13 months, the usual maximum for a stored consent decision. */
const MAX_AGE_S = 60 * 60 * 24 * 395;

function readCookie(name: string): string | null {
  const match = document.cookie.split("; ").find((c) => c.startsWith(`${name}=`));
  return match ? decodeURIComponent(match.slice(name.length + 1)) : null;
}

/** localStorage first, with the conventional euconsent-v2 cookie as a fallback and for interop. */
export const browserStorage: ConsentStorage = {
  read() {
    try {
      return localStorage.getItem(KEY) ?? readCookie(COOKIE);
    } catch {
      return readCookie(COOKIE);
    }
  },
  write(tcString) {
    try {
      localStorage.setItem(KEY, tcString);
    } catch {
      // Storage can be blocked; the cookie still works.
    }
    document.cookie = `${COOKIE}=${encodeURIComponent(tcString)}; path=/; max-age=${MAX_AGE_S}; SameSite=Lax`;
  },
  clear() {
    try {
      localStorage.removeItem(KEY);
    } catch {
      // ignore
    }
    document.cookie = `${COOKIE}=; path=/; max-age=0; SameSite=Lax`;
  },
};

export function memoryStorage(initial: string | null = null): ConsentStorage {
  let value = initial;
  return {
    read: () => value,
    write: (v) => void (value = v),
    clear: () => void (value = null),
  };
}
