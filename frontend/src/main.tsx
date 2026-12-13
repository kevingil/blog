import React from 'react'
import ReactDOM from 'react-dom/client'

import './index.css'

import { RouterProvider, createRouter } from '@tanstack/react-router'
import { routeTree } from './routeTree.gen'
import { trackPageView } from './lib/analytics'
import { isStaffBrowser, recordVisit } from './lib/visits'
import { AuthProvider, useAuthContext } from './services/auth/auth'

// A tab kept from before a deploy still runs the old build, whose lazy route
// chunks are gone from the server. iOS Safari and Chrome restore such tabs
// instead of reloading them. Reload once to pick up the current build; the
// timestamp stops a reload loop if the chunk is missing for another reason.
const CHUNK_RELOAD_KEY = 'chunk-reload-at';
const CHUNK_RELOAD_WINDOW_MS = 10_000;

window.addEventListener('vite:preloadError', (event) => {
  let last = 0;
  try {
    last = Number(sessionStorage.getItem(CHUNK_RELOAD_KEY)) || 0;
    if (Date.now() - last < CHUNK_RELOAD_WINDOW_MS) return;
    sessionStorage.setItem(CHUNK_RELOAD_KEY, String(Date.now()));
  } catch {
    // Without sessionStorage there is no loop guard; let the error surface.
    return;
  }
  event.preventDefault();
  window.location.reload();
});

const router = createRouter({
  routeTree,
  context: {
    auth: undefined!, // RouterWithAuth supplies the live auth context
  },
  defaultErrorComponent: ({ error }) => {
    console.error("Error:", error);
    return null;
  },
})

router.subscribe("onResolved", ({ toLocation }) => {
  const path = `${toLocation.pathname}${toLocation.searchStr}`;
  if (!isStaffBrowser()) trackPageView(path);
  recordVisit(toLocation.pathname);
});

// Register the router instance for type safety
declare module '@tanstack/react-router' {
  interface Register {
    router: typeof router
  }
}

function RouterWithAuth() {
  const auth = useAuthContext();
  const signedIn = React.useRef(auth.isAuthenticated);

  // Guards only run on navigation. Re-run them when the session starts or ends
  // so a dead session leaves the dashboard at once.
  React.useEffect(() => {
    if (signedIn.current === auth.isAuthenticated) {
      return;
    }
    signedIn.current = auth.isAuthenticated;
    void router.invalidate();
  }, [auth.isAuthenticated]);

  return <RouterProvider router={router} context={{ auth }} />;
}

const rootElement = document.getElementById('root')!

if (!rootElement.innerHTML) {
  const root = ReactDOM.createRoot(rootElement)
  root.render(
    <React.StrictMode>
      <AuthProvider>
        <RouterWithAuth />
      </AuthProvider>
    </React.StrictMode>
  )
}
