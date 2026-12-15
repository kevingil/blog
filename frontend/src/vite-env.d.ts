/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_GA_MEASUREMENT_ID?: string;
  /** "true" shows a direct Google button on the login page. Needs Google OAuth set up in WorkOS. */
  readonly VITE_WORKOS_GOOGLE?: string;
}

interface Window {
  dataLayer?: unknown[];
  gtag?: (...args: unknown[]) => void;
}
