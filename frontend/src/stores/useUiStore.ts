"use client";

import { create, type UseBoundStore, type StoreApi } from "zustand";

import { DEFAULT_LOCALE, normalizeLocale, type Locale } from "@/lib/i18n";
import type { AnimationMode } from "@/lib/motion/config";

const STORAGE_KEY = "oxi-ui-settings";
const LOCALE_STORAGE_KEY = "oxi-locale";

interface PersistedSettings {
  sidebarWidth: number;
  messageListWidth: number;
}

function loadSettings(): PersistedSettings {
  if (typeof window === "undefined") {
    return { sidebarWidth: 200, messageListWidth: 420 };
  }
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      return {
        sidebarWidth: parsed.sidebarWidth ?? 200,
        messageListWidth: parsed.messageListWidth ?? 420,
      };
    }
  } catch {
    // ignore
  }
  return { sidebarWidth: 200, messageListWidth: 420 };
}

function saveSettings(settings: Partial<PersistedSettings>) {
  try {
    const current = loadSettings();
    localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({ ...current, ...settings }),
    );
  } catch {
    // ignore
  }
}

/**
 * Keep the browser locale ready for the first client update. useLocale supplies
 * the English server snapshot during hydration of the static export.
 * PreferencesLoader then confirms the account's saved language from the API.
 */
function loadLocale(): Locale {
  if (typeof window === "undefined") return DEFAULT_LOCALE;
  try {
    const stored = localStorage.getItem(LOCALE_STORAGE_KEY);
    if (stored) return normalizeLocale(stored);
    return normalizeLocale(navigator.language);
  } catch {
    return DEFAULT_LOCALE;
  }
}

function saveLocale(locale: Locale) {
  try {
    localStorage.setItem(LOCALE_STORAGE_KEY, locale);
  } catch {
    // ignore
  }
}

export type ThemeMode = "light" | "dark" | "system";

const DEFAULT_EFFECTIVE_ANIMATION_MODE: AnimationMode = "medium";

export interface AnimationModeState {
  storedMode: AnimationMode | null;
  effectiveMode: AnimationMode;
}

export interface UiState {
  activeFolder: string;
  selectedMessageUid: number | null;
  sidebarWidth: number;
  messageListWidth: number;
  readingPaneVisible: boolean;
  sidebarOpen: boolean;
  density: "compact" | "comfortable";
  theme: ThemeMode;
  locale: Locale;
  searchQuery: string;
  searchActive: boolean;
  viewMode: "mail" | "contacts" | "settings" | "calendar";
  selectedMessageUids: number[];
  bulkSelectMode: boolean;
  activeTagId: string | null;
  shortcutsOpen: boolean;
  commandPaletteOpen: boolean;
  keyboardNav: boolean;
  composeFormat: "html" | "text";
  storedAnimationMode: AnimationMode | null;
  effectiveAnimationMode: AnimationMode;
  searchSortOrder: "date_desc" | "date_asc";
  searchResultCount: number | null;
  /** Current page (0-based) in the message list pagination. */
  messagesPage: number;
  /** Messages shown per page in the message list (from display preferences). */
  messagesPerPage: number;

  setActiveTag: (tagId: string | null) => void;
  setActiveFolder: (folder: string) => void;
  selectMessage: (uid: number | null) => void;
  setSidebarWidth: (width: number) => void;
  setMessageListWidth: (width: number) => void;
  setReadingPaneVisible: (visible: boolean) => void;
  setSidebarOpen: (open: boolean) => void;
  setDensity: (density: "compact" | "comfortable") => void;
  setTheme: (theme: ThemeMode) => void;
  setLocale: (locale: Locale) => void;
  setSearchQuery: (query: string) => void;
  setSearchActive: (active: boolean) => void;
  clearSearch: () => void;
  setViewMode: (mode: "mail" | "contacts" | "settings" | "calendar") => void;
  toggleBulkSelect: (uid: number) => void;
  selectAllMessages: (uids: number[]) => void;
  clearBulkSelection: () => void;
  setBulkSelectMode: (mode: boolean) => void;
  setShortcutsOpen: (open: boolean) => void;
  setCommandPaletteOpen: (open: boolean) => void;
  setKeyboardNav: (active: boolean) => void;
  setComposeFormat: (format: "html" | "text") => void;
  setAnimationModeState: (state: AnimationModeState) => void;
  isAnimationOff: () => boolean;
  setSearchSortOrder: (order: "date_desc" | "date_asc") => void;
  setSearchResultCount: (count: number | null) => void;
  setMessagesPage: (page: number) => void;
  setMessagesPerPage: (perPage: number) => void;
}

const initial = loadSettings();
const initialLocale = loadLocale();

export const useUiStore: UseBoundStore<StoreApi<UiState>> = create<UiState>((set) => ({
  activeFolder: "INBOX",
  selectedMessageUid: null,
  sidebarWidth: initial.sidebarWidth,
  messageListWidth: initial.messageListWidth,
  readingPaneVisible: true,
  sidebarOpen: false,
  density: "comfortable",
  theme: "system",
  locale: initialLocale,
  searchQuery: "",
  searchActive: false,
  viewMode: "mail",
  selectedMessageUids: [],
  bulkSelectMode: false,
  activeTagId: null,
  shortcutsOpen: false,
  commandPaletteOpen: false,
  keyboardNav: false,
  composeFormat: "html",
  storedAnimationMode: null,
  effectiveAnimationMode: DEFAULT_EFFECTIVE_ANIMATION_MODE,
  searchSortOrder: "date_desc",
  searchResultCount: null,
  messagesPage: 0,
  messagesPerPage: 15,

  setActiveTag: (tagId) =>
    set({ sidebarOpen: false, activeTagId: tagId, selectedMessageUid: null, selectedMessageUids: [], bulkSelectMode: false }),
  setActiveFolder: (folder) =>
    set({ sidebarOpen: false, activeFolder: folder, activeTagId: null, selectedMessageUid: null, selectedMessageUids: [], bulkSelectMode: false, messagesPage: 0 }),
  selectMessage: (uid) => set({ selectedMessageUid: uid }),
  setSidebarWidth: (width) => {
    saveSettings({ sidebarWidth: width });
    set({ sidebarWidth: width });
  },
  setMessageListWidth: (width) => {
    saveSettings({ messageListWidth: width });
    set({ messageListWidth: width });
  },
  setReadingPaneVisible: (visible) => set({ readingPaneVisible: visible }),
  setSidebarOpen: (open) => set({ sidebarOpen: open }),
  setDensity: (density) => set({ density }),
  setTheme: (theme) => set({ theme }),
  setLocale: (locale) => {
    saveLocale(locale);
    set({ locale });
  },
  setSearchQuery: (query) => set({ searchQuery: query }),
  setSearchActive: (active) => set({ searchActive: active }),
  clearSearch: () => set({ searchQuery: "", searchActive: false, searchResultCount: null }),
  setViewMode: (mode) => set({ viewMode: mode, sidebarOpen: false }),
  toggleBulkSelect: (uid) =>
    set((state) => {
      const exists = state.selectedMessageUids.includes(uid);
      const next = exists
        ? state.selectedMessageUids.filter((id) => id !== uid)
        : [...state.selectedMessageUids, uid];
      return {
        selectedMessageUids: next,
        bulkSelectMode: next.length > 0 ? true : state.bulkSelectMode,
      };
    }),
  selectAllMessages: (uids) => set({ selectedMessageUids: uids, bulkSelectMode: true }),
  clearBulkSelection: () => set({ selectedMessageUids: [], bulkSelectMode: false }),
  setBulkSelectMode: (mode) =>
    set({ bulkSelectMode: mode, selectedMessageUids: mode ? [] : [] }),
  setShortcutsOpen: (open) => set({ shortcutsOpen: open }),
  setCommandPaletteOpen: (open) => set({ commandPaletteOpen: open }),
  setKeyboardNav: (active) => set({ keyboardNav: active }),
  setComposeFormat: (format) => set({ composeFormat: format }),
  setAnimationModeState: ({ storedMode, effectiveMode }) =>
    set({
      storedAnimationMode: storedMode,
      effectiveAnimationMode: effectiveMode,
    }),
  isAnimationOff: () => useUiStore.getState().effectiveAnimationMode === "off",
  setSearchSortOrder: (order) => set({ searchSortOrder: order }),
  setSearchResultCount: (count) => set({ searchResultCount: count }),
  setMessagesPage: (page) => set({ messagesPage: Math.max(0, page) }),
  // Changing the page size invalidates the current page number; go back to the first page.
  setMessagesPerPage: (perPage) => set({ messagesPerPage: perPage, messagesPage: 0 }),
}));
