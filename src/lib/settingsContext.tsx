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

export const DEFAULT_SETTINGS: AppSettings = {
  appName: 'ScolaUjian',
  schoolName: 'SMP Negeri 1 Nusantara',
  logoDataUrl: '',
  accentColor: '#1d4ed8',
  blockTabSwitch: true,
  tabSwitchLimit: 1,
  loginSubtitle:
    'Masukkan nomor peserta dan password yang tertera pada kartu ujian Anda.',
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

interface SettingsContextValue {
  settings: AppSettings;
  refreshSettings: () => Promise<void>;
  setSettingsState: (next: AppSettings) => void;
}

const SettingsContext = createContext<SettingsContextValue>({
  settings: DEFAULT_SETTINGS,
  refreshSettings: async () => {},
  setSettingsState: () => {},
});

export function SettingsProvider({ children }: { children: ReactNode }) {
  const [settings, setSettings] = useState<AppSettings>(DEFAULT_SETTINGS);

  const applyTheme = useCallback((s: AppSettings) => {
    const accent = s.accentColor || '#1d4ed8';
    document.documentElement.style.setProperty('--app-accent', accent);
    document.documentElement.style.setProperty(
      '--app-accent-fg',
      getAccentForegroundColor(accent),
    );
    document.title = `${s.appName} — ${s.schoolName}`;
  }, []);

  const refreshSettings = useCallback(async () => {
    try {
      const res = await api.getSettings();
      const merged = { ...DEFAULT_SETTINGS, ...res.settings };
      setSettings(merged);
      applyTheme(merged);
    } catch {
      applyTheme(DEFAULT_SETTINGS);
    }
  }, [applyTheme]);

  useEffect(() => {
    void refreshSettings();
  }, [refreshSettings]);

  const setSettingsState = useCallback(
    (next: AppSettings) => {
      const merged = { ...DEFAULT_SETTINGS, ...next };
      setSettings(merged);
      applyTheme(merged);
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
      value={{ settings, refreshSettings, setSettingsState }}
    >
      {children}
    </SettingsContext.Provider>
  );
}

export function useAppSettings() {
  return useContext(SettingsContext);
}
