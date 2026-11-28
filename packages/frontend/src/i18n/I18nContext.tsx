import { createContext, type ReactNode, useCallback, useContext, useEffect, useState } from 'react';
import { DEFAULT_TAG_UUIDS, isLanguageCode, type LanguageCode, type Tag } from '@cardium/shared';
import en from './en.json';
import de from './de.json';

type TranslationTree = Record<string, unknown>;

const DICTIONARIES: Record<LanguageCode, TranslationTree> = {
  en,
  de,
};

function lookupKey(tree: TranslationTree, path: string): string | undefined {
  const parts = path.split('.');
  let current: unknown = tree;
  for (const part of parts) {
    if (current && typeof current === 'object' && part in (current as Record<string, unknown>)) {
      current = (current as Record<string, unknown>)[part];
    } else {
      return undefined;
    }
  }
  return typeof current === 'string' ? current : undefined;
}

export interface I18nContextValue {
  language: LanguageCode;
  setLanguage: (lang: LanguageCode) => void;
  t: (key: string, params?: Record<string, string | number>) => string;
  formatTagName: (tag: Pick<Tag, 'uuid' | 'name'>) => string;
}

const I18nContext = createContext<I18nContextValue | null>(null);

const STORAGE_KEY = 'cardium.language';

export function I18nProvider({ children }: { children: ReactNode }) {
  const [language, setLanguageState] = useState<LanguageCode>(() => {
    try {
      const stored = localStorage.getItem(STORAGE_KEY);
      if (isLanguageCode(stored)) return stored;
    } catch {
      // ignore storage errors
    }
    return 'en';
  });

  const setLanguage = useCallback((lang: LanguageCode) => {
    setLanguageState(lang);
    try {
      localStorage.setItem(STORAGE_KEY, lang);
    } catch {
      // ignore storage errors
    }
  }, []);

  useEffect(() => {
    document.documentElement.lang = language;
  }, [language]);

  const t = useCallback(
    (key: string, params?: Record<string, string | number>): string => {
      const template =
        lookupKey(DICTIONARIES[language], key) ??
        lookupKey(DICTIONARIES.en, key) ??
        key;

      if (!params) return template;
      return template.replace(/\{(\w+)\}/g, (_, token: string) =>
        token in params ? String(params[token]) : `{${token}}`,
      );
    },
    [language],
  );

  const formatTagName = useCallback(
    (tag: Pick<Tag, 'uuid' | 'name'>): string => {
      if (tag.uuid === DEFAULT_TAG_UUIDS.PRIVATE && tag.name === 'Private') {
        return t('defaultTags.private');
      }
      if (tag.uuid === DEFAULT_TAG_UUIDS.WORK && tag.name === 'Work') {
        return t('defaultTags.work');
      }
      return tag.name;
    },
    [t],
  );

  return (
    <I18nContext.Provider value={{ language, setLanguage, t, formatTagName }}>
      {children}
    </I18nContext.Provider>
  );
}

export function useI18n(): I18nContextValue {
  const ctx = useContext(I18nContext);
  if (!ctx) {
    throw new Error('useI18n must be used within an I18nProvider');
  }
  return ctx;
}
