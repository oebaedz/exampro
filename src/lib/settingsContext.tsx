import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useState,
  type ReactNode,
} from 'react';
import { api } from './api';
import { supabaseClient } from './supabaseClient';
import type { AppSettings } from '../types/exam';

const INITIAL_SETTINGS: AppSettings = {
  appName: '',
  schoolName: '',
  logoDataUrl: '',
  accentColor: '#1d4ed8',
  blockTabSwitch: true,
  tabSwitchLimit: 1,
  showScoreToStudent: true,
  showReviewToStudent: false,
  loginSubtitle: '',
  scheduleDocumentTitle: 'JADWAL PELAKSANAAN UJIAN',
  signerCity: '',
  signerTitle: 'Kepala Sekolah',
  signerName: '',
  signerNip: '',
};

export const DEFAULT_SETTINGS: AppSettings = {
  appName: 'Portal Ujian',
  schoolName: '',
  logoDataUrl: '',
  accentColor: '#1d4ed8',
  blockTabSwitch: true,
  tabSwitchLimit: 1,
  showScoreToStudent: true,
  showReviewToStudent: false,
  loginSubtitle:
    'Masukkan nomor peserta dan password yang tertera pada kartu ujian Anda.',
  scheduleDocumentTitle: 'JADWAL PELAKSANAAN UJIAN',
  signerCity: '',
  signerTitle: 'Kepala Sekolah',
  signerName: '',
  signerNip: '',
};

export function getRelativeLuminance(hex: string): number {
  const clean = hex.replace('#', '');
  if (clean.length !== 6) return 0.2;
  const r = parseInt(clean.slice(0, 2), 16) / 255;
  const g = parseInt(clean.slice(2, 4), 16) / 255;
  const b = parseInt(clean.slice(4, 6), 16) / 255;
  const toLinear = (c: number) =>
    c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
  return 0.2126 * toLinear(r) + 0.7152 * toLinear(g) + 0.0722 * toLinear(b);
}

export function getAccentForegroundColor(hex: string): '#ffffff' | '#0f172a' {
  return getRelativeLuminance(hex) > 0.42 ? '#0f172a' : '#ffffff';
}

function escapeXmlAttr(str: string): string {
  return str.replace(/[<>&'"]/g, (ch) => {
    switch (ch) {
      case '<':
        return '&lt;';
      case '>':
        return '&gt;';
      case '&':
        return '&amp;';
      case "'":
        return '&apos;';
      case '"':
        return '&quot;';
      default:
        return ch;
    }
  });
}

function applyFavicon(logoDataUrl: string, accentColor: string, appName: string) {
  let link = document.querySelector<HTMLLinkElement>('link[rel="icon"]');
  if (!link) {
    link = document.createElement('link');
    link.rel = 'icon';
    document.head.appendChild(link);
  }

  if (logoDataUrl && logoDataUrl.trim()) {
    if (logoDataUrl.startsWith('data:image/svg+xml')) {
      link.type = 'image/svg+xml';
    } else if (logoDataUrl.startsWith('data:image/png')) {
      link.type = 'image/png';
    } else if (logoDataUrl.startsWith('data:image/jpeg')) {
      link.type = 'image/jpeg';
    } else {
      link.removeAttribute('type');
    }
    link.href = logoDataUrl;
    return;
  }

  const initial = escapeXmlAttr((appName || 'U').trim().charAt(0).toUpperCase() || 'U');
  const bg = /^#[0-9a-fA-F]{6}$/.test(accentColor) ? accentColor : '#1d4ed8';
  const fg = getAccentForegroundColor(bg);
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" rx="14" fill="${bg}"/><text x="32" y="43" text-anchor="middle" font-family="system-ui,-apple-system,sans-serif" font-size="32" font-weight="700" fill="${fg}">${initial}</text></svg>`;
  link.type = 'image/svg+xml';
  link.href = `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`;
}

interface SettingsContextValue {
  settings: AppSettings;
  settingsLoaded: boolean;
  refreshSettings: () => Promise<void>;
  setSettingsState: (next: AppSettings) => void;
}

const SettingsContext = createContext<SettingsContextValue>({
  settings: INITIAL_SETTINGS,
  settingsLoaded: false,
  refreshSettings: async () => {},
  setSettingsState: () => {},
});

export function SettingsProvider({ children }: { children: ReactNode }) {
  const [settings, setSettings] = useState<AppSettings>(INITIAL_SETTINGS);
  const [settingsLoaded, setSettingsLoaded] = useState(false);

  const applyTheme = useCallback((s: AppSettings, updateTitleAndIcon: boolean) => {
    const accent = s.accentColor || '#1d4ed8';
    document.documentElement.style.setProperty('--app-accent', accent);
    document.documentElement.style.setProperty(
      '--app-accent-fg',
      getAccentForegroundColor(accent),
    );
    if (updateTitleAndIcon) {
      const appTitle = s.appName?.trim();
      const school = s.schoolName?.trim();
      document.title =
        appTitle && school
          ? `${appTitle} — ${school}`
          : appTitle || school || 'Portal Ujian Online';
      applyFavicon(s.logoDataUrl, accent, appTitle || 'U');
    }
  }, []);

  const refreshSettings = useCallback(async () => {
    try {
      const res = await api.getSettings();
      const merged = { ...DEFAULT_SETTINGS, ...res.settings };
      setSettings(merged);
      applyTheme(merged, true);
    } catch {
      setSettings(DEFAULT_SETTINGS);
      applyTheme(DEFAULT_SETTINGS, true);
    } finally {
      setSettingsLoaded(true);
    }
  }, [applyTheme]);

  useEffect(() => {
    void refreshSettings();
  }, [refreshSettings]);

  const setSettingsState = useCallback(
    (next: AppSettings) => {
      const merged = { ...DEFAULT_SETTINGS, ...next };
      setSettings(merged);
      setSettingsLoaded(true);
      applyTheme(merged, true);
    },
    [applyTheme],
  );

  useEffect(() => {
    if (!supabaseClient) return;
    const client = supabaseClient;
    const channel = client
      .channel('exa-settings')
      .on('broadcast', { event: 'settings:updated' }, ({ payload }) => {
        const next = (payload as { settings?: AppSettings })?.settings;
        if (next) {
          setSettingsState(next);
        }
      })
      .subscribe();

    return () => {
      void client.removeChannel(channel);
    };
  }, [setSettingsState]);

  return (
    <SettingsContext.Provider
      value={{ settings, settingsLoaded, refreshSettings, setSettingsState }}
    >
      {children}
    </SettingsContext.Provider>
  );
}

export function useAppSettings() {
  return useContext(SettingsContext);
}
