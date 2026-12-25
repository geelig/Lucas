import { useEffect, useRef, useState } from 'react';
import type { Preferences } from '../types';
import { backend } from '../backend';
import { apply, defaultPalette, load, save, type CustomAppearance } from '../appearance';

/**
 * Draft state for the appearance studio: palette overrides, hex edits,
 * preference rebasing and save/export actions. Effect order is unchanged from
 * the original in-component implementation (single preference-sync effect).
 */
export function usePaletteDraft(preferences: Preferences, onChange: (preferences: Preferences) => void) {
  const [appearance, setAppearance] = useState<CustomAppearance>(() => ({ ...load(preferences.theme, preferences.terminalPalette) }));
  const [hexDrafts, setHexDrafts] = useState<Partial<Record<keyof CustomAppearance, string>>>({});
  const [draftPreferences, setDraftPreferences] = useState(preferences);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const paletteKeyRef = useRef(`${preferences.theme}|${preferences.terminalPalette}`);

  useEffect(() => {
    setDraftPreferences(preferences);
    const key = `${preferences.theme}|${preferences.terminalPalette}`;
    if (paletteKeyRef.current !== key) {
      paletteKeyRef.current = key;
      setAppearance({ ...load(preferences.theme, preferences.terminalPalette) });
      setHexDrafts({});
    }
  }, [preferences]);

  const setColor = (role: keyof CustomAppearance, value: string) => {
    setAppearance((current) => ({ ...current, [role]: value.toLowerCase() }));
    setMessage('');
  };

  const setHexDraft = (role: keyof CustomAppearance, value: string) => {
    setHexDrafts((current) => ({ ...current, [role]: value }));
    if (/^#[0-9a-fA-F]{6}$/.test(value)) setColor(role, value);
  };

  const commitHexDraft = (role: keyof CustomAppearance) => {
    setHexDrafts((current) => { const next = { ...current }; delete next[role]; return next; });
  };

  // Keep only the roles the user actually changed when switching theme or preset.
  const rebaseAppearance = (nextPreferences: Preferences) => {
    const previousDefaults = defaultPalette(draftPreferences.theme, draftPreferences.terminalPalette);
    const nextDefaults = defaultPalette(nextPreferences.theme, nextPreferences.terminalPalette);
    const overrides: Partial<CustomAppearance> = {};
    for (const key of Object.keys(nextDefaults) as (keyof CustomAppearance)[]) {
      if (appearance[key] !== previousDefaults[key]) overrides[key] = appearance[key];
    }
    paletteKeyRef.current = `${nextPreferences.theme}|${nextPreferences.terminalPalette}`;
    setAppearance({ ...nextDefaults, ...overrides });
    setHexDrafts({});
  };

  const setPreference = <K extends keyof Preferences>(key: K, value: Preferences[K]) => {
    const next = { ...draftPreferences, [key]: value };
    if ((key === 'theme' || key === 'terminalPalette') && value !== draftPreferences[key]) rebaseAppearance(next);
    setDraftPreferences(next);
    onChange(next);
  };

  const saveAndApply = () => {
    const next = save(appearance, draftPreferences.theme, draftPreferences.terminalPalette);
    setAppearance(next);
    apply(next);
    onChange(draftPreferences);
    setError('');
    setMessage('外观已保存并应用。');
  };

  const restoreDefaults = () => {
    setAppearance({ ...defaultPalette(draftPreferences.theme, draftPreferences.terminalPalette) });
    setHexDrafts({});
    setError('');
    setMessage('已恢复当前主题的默认配色，点击“保存应用”后生效。');
  };

  const exportAppearance = async () => {
    setBusy(true);
    setError('');
    setMessage('');
    try {
      const content = JSON.stringify({ version: 1, appearance, preferences: draftPreferences }, null, 2);
      const path = await backend.saveTextFile('lucasterm-appearance.json', content);
      setMessage(typeof path === 'string' && path ? `已导出到 ${path}` : '外观配置已导出。');
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setBusy(false);
    }
  };

  return {
    appearance, hexDrafts, draftPreferences, message, error, busy,
    setColor, setHexDraft, commitHexDraft, setPreference, saveAndApply, restoreDefaults, exportAppearance,
  };
}
