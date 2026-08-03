import { createSlice, type PayloadAction } from '@reduxjs/toolkit';

export type ThemePreference = 'system' | 'light' | 'dark';

export interface UiState {
  theme: ThemePreference;
  /** Resolved mode, after applying the OS setting when preference is `system`. */
  resolvedTheme: 'light' | 'dark';
  sidebarOpen: boolean;
  notificationsOpen: boolean;
  /**
   * Per-chart table-view toggles, keyed by chart id.
   *
   * Every chart has a table twin: it is the accessible equivalent for anything the
   * colour encoding alone conveys, and the relief required by the light-mode
   * contrast warning on the aqua series colour.
   */
  tableViews: Record<string, boolean>;
}

const THEME_KEY = 'analytics.theme';

const initialState: UiState = {
  theme: 'system',
  resolvedTheme: 'light',
  sidebarOpen: false,
  notificationsOpen: false,
  tableViews: {},
};

const uiSlice = createSlice({
  name: 'ui',
  initialState,
  reducers: {
    themeSet(state, action: PayloadAction<ThemePreference>) {
      state.theme = action.payload;
      if (typeof window === 'undefined') return;

      window.localStorage.setItem(THEME_KEY, action.payload);

      const systemDark = window.matchMedia('(prefers-color-scheme: dark)').matches;
      state.resolvedTheme =
        action.payload === 'system' ? (systemDark ? 'dark' : 'light') : action.payload;

      // `data-theme` is stamped on the root so the CSS toggle scope wins over the
      // media query. Removing it hands control back to the OS setting.
      if (action.payload === 'system') {
        document.documentElement.removeAttribute('data-theme');
      } else {
        document.documentElement.setAttribute('data-theme', action.payload);
      }
    },

    themeRestored(state) {
      if (typeof window === 'undefined') return;
      const stored = window.localStorage.getItem(THEME_KEY) as ThemePreference | null;
      const preference = stored ?? 'system';
      const systemDark = window.matchMedia('(prefers-color-scheme: dark)').matches;

      state.theme = preference;
      state.resolvedTheme =
        preference === 'system' ? (systemDark ? 'dark' : 'light') : preference;

      if (preference !== 'system') {
        document.documentElement.setAttribute('data-theme', preference);
      }
    },

    /** Keeps the resolved mode in sync when the OS flips and we follow it. */
    systemThemeChanged(state, action: PayloadAction<'light' | 'dark'>) {
      if (state.theme === 'system') state.resolvedTheme = action.payload;
    },

    sidebarToggled(state, action: PayloadAction<boolean | undefined>) {
      state.sidebarOpen = action.payload ?? !state.sidebarOpen;
    },

    notificationsToggled(state, action: PayloadAction<boolean | undefined>) {
      state.notificationsOpen = action.payload ?? !state.notificationsOpen;
    },

    tableViewToggled(state, action: PayloadAction<string>) {
      state.tableViews[action.payload] = !state.tableViews[action.payload];
    },
  },
});

export const {
  themeSet,
  themeRestored,
  systemThemeChanged,
  sidebarToggled,
  notificationsToggled,
  tableViewToggled,
} = uiSlice.actions;

export default uiSlice.reducer;
