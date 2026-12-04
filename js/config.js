// Frontend configuration. No secrets belong here: this file is public on GitHub Pages.
export const CONFIG = {
  // Apps Script web app URL (Deploy > Manage deployments > Web app URL). Leave empty for demo mode.
  API_URL: 'https://script.google.com/macros/s/AKfycbxHxlhdMpzkrJnm0SyaLXpfaPFeYqqhZKjEFv_2NgMVOpqp488yCVzzXreOGHN9fgAo/exec',
  // OAuth 2.0 Web client ID for "Sign in with Google" (Google Cloud console > Credentials).
  GOOGLE_CLIENT_ID: '560389458832-9kp05uko6k3a1265mq1r908mc0j5oh65.apps.googleusercontent.com',
  REQUEST_TIMEOUT_MS: 30000,
  APP_NAME: 'B-LED',
};

// Demo mode runs the real backend logic in this browser against an in-memory copy of the
// database with test fixtures. It never contacts Google and never touches live data.
export const DEMO = !CONFIG.API_URL || new URLSearchParams(location.search).get('demo') === '1';

// True when the app is shown inside another page (for example a preview frame), where printing
// and file downloads are not available.
export const EMBEDDED = (() => { try { return window.self !== window.top; } catch { return true; } })();
