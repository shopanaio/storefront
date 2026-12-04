import type { ApolloEnvironmentConfig } from '@shopana/storefront-sdk/graphql/apollo/types';
import type { CartConfig } from '@shopana/storefront-sdk/modules/cart/core/config';
import type { StorefrontRoutingConfig } from '@shopana/storefront-sdk/routing';
import type { AppPreloadConfig } from '@shopana/storefront-sdk/server/app';
import type { ServerRequestScope } from '@shopana/storefront-sdk/server/requestScope';
import type { RuntimeTitleTemplate } from '../core/site';
import type { HydratedPage } from './hydration';

type PrepareDocumentShell = (html: string, page: HydratedPage) => string;

export const documentShellPreparers = new WeakMap<
  ServerRequestScope,
  PrepareDocumentShell
>();

/** The app's `hydrationFiles` for the locale of a request, by its scope. */
export const documentHydrationFiles = new WeakMap<
  ServerRequestScope,
  (page: HydratedPage) => readonly string[]
>();

/**
 * The storefront app of a React Router theme (`src/runtime/app.ts`): what the Next.js runtime
 * reads from the middleware and `AppProvider` props. The middleware matches the locale segment
 * against the store languages and applies `routing`; the root loader loads the store, cart,
 * session and `preload` queries; the root providers use the environment and cart config.
 * The document preparation hook and `hydrationFiles` are used only on the server.
 */
export interface RuntimeAppDefinition {
  environmentConfig: ApolloEnvironmentConfig;
  routing: StorefrontRoutingConfig;
  cartConfig: CartConfig;
  preload?: AppPreloadConfig;
  /** Changes the initial React flush before it goes to the browser. */
  prepareDocumentShell?: PrepareDocumentShell;
  /**
   * The files of the code the browser loads before it hydrates `page` (what the client entry
   * and `waitBeforeHydration` wait for: the page's modules, the dictionary of `locale`, an app
   * in a chunk of its own), from `?client-files` imports. The document names them as
   * `modulepreload` links, so they load with its own modules instead of once those have run.
   */
  hydrationFiles?: (
    page: HydratedPage,
    context: {
      /** The language tag of the request (`<html lang>`). */ locale: string;
    }
  ) => readonly string[];
  /**
   * The title of a page with the store in it ("Socks — Shop" for "Socks"). A page without a
   * title has the title of the theme layout's `meta`.
   */
  titleTemplate?: RuntimeTitleTemplate;
}

export function defineRuntimeApp<const TApp extends RuntimeAppDefinition>(
  app: TApp
): TApp {
  return app;
}
