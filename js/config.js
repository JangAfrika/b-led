// Frontend configuration. No secrets belong here: this file is public on GitHub Pages.
export const CONFIG = {
  // Apps Script web app URL (Deploy > Manage deployments > Web app URL). Required: paste your own URL here.
  API_URL: 'https://script.google.com/macros/s/AKfycbxoGCPhGEOA8RGqCC_9XD63CLbgXtzjyxP0em2y-aoRxRcPEWxpMbedc5gZyk2edLcH/exec',
  // OAuth 2.0 Web client ID for "Sign in with Google" (Google Cloud console > Credentials).
  GOOGLE_CLIENT_ID: '560389458832-9kp05uko6k3a1265mq1r908mc0j5oh65.apps.googleusercontent.com',
  REQUEST_TIMEOUT_MS: 30000,
  APP_NAME: 'B-LED',
};

// True when the app is shown inside another page (for example a preview frame), where printing
// and file downloads are not available.
export const EMBEDDED = (() => { try { return window.self !== window.top; } catch { return true; } })();
