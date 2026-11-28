// Shared Firebase Web Auth helper for /login and /pricing.
// Keeps the browser's persisted Firebase Auth session in sync across tabs and reloads
// so /pricing never gets stuck redirecting signed-in users back to /login.

const FIREBASE_APP_CDN = 'https://www.gstatic.com/firebasejs/11.0.2/firebase-app.js';
const FIREBASE_AUTH_CDN = 'https://www.gstatic.com/firebasejs/11.0.2/firebase-auth.js';

let configPromise = null;
let initPromise = null;

export function clearStoredWebSession() {
  try {
    sessionStorage.removeItem('helm_web_id_token');
    sessionStorage.removeItem('helm_web_email');
  } catch {
    // Ignore storage restrictions
  }
}

export function storeWebSession(idToken, email) {
  try {
    if (idToken) sessionStorage.setItem('helm_web_id_token', idToken);
    if (email) sessionStorage.setItem('helm_web_email', email);
  } catch {
    // Ignore storage restrictions
  }
}

export async function getAuthConfig() {
  if (!configPromise) {
    configPromise = fetch('/api/auth/config')
      .then((res) => (res.ok ? res.json() : { enabled: false }))
      .catch(() => ({ enabled: false }));
  }
  return configPromise;
}

export async function initFirebaseWebAuth() {
  if (!initPromise) {
    initPromise = (async () => {
      const cfg = await getAuthConfig();
      if (!cfg?.enabled || !cfg.firebase?.apiKey) {
        return { enabled: false, auth: null, authModule: null, user: null, config: cfg };
      }

      const [appMod, authMod] = await Promise.all([
        import(FIREBASE_APP_CDN),
        import(FIREBASE_AUTH_CDN),
      ]);

      const existingApps = typeof appMod.getApps === 'function' ? appMod.getApps() : [];
      const app =
        existingApps.length > 0 ? existingApps[0] : appMod.initializeApp(cfg.firebase);
      const auth = authMod.getAuth(app);

      if (typeof auth.authStateReady === 'function') {
        await auth.authStateReady();
      } else {
        await new Promise((resolve) => {
          const unsub = authMod.onAuthStateChanged(auth, () => {
            unsub();
            resolve();
          });
        });
      }

      return {
        enabled: true,
        auth,
        authModule: authMod,
        user: auth.currentUser ?? null,
        config: cfg,
      };
    })();
  }
  const ctx = await initPromise;
  return {
    ...ctx,
    user: ctx.auth?.currentUser ?? ctx.user ?? null,
  };
}

export async function getFreshWebIdToken(forceRefresh = false) {
  const ctx = await initFirebaseWebAuth();
  if (!ctx.enabled || !ctx.auth) {
    return { enabled: false, token: null, user: null };
  }

  const user = ctx.auth.currentUser;
  if (!user) {
    clearStoredWebSession();
    return { enabled: true, token: null, user: null };
  }

  const token = await user.getIdToken(forceRefresh);
  storeWebSession(token, user.email || '');
  return { enabled: true, token, user };
}
