/**
 * Stands in for `src/store` when the scanner page is built (see vite.config.ts).
 *
 * The page shares its screens and its texts with the app, and the module with the texts
 * also holds the hooks that read the language from the app's store. Nothing on the page
 * calls them — but importing them would drag the whole store, and Firebase with it, into
 * a page that has no use for either.
 */
export function useStore(): never {
  throw new Error('the scanner page has no store');
}
