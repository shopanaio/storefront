import { GAContext, GAProvider, type GA4Config } from '@shopana/ga';
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  type ReactNode,
  type RefCallback,
} from 'react';
import { StorefrontAnalytics, type AnalyticsCore } from './analytics';
import type { AnalyticsPageType } from './events';
import type { AnalyticsItemInput, AnalyticsList } from './items';

const CoreContext = createContext<AnalyticsCore | null>(null);
const PlacementContext = createContext<string | undefined>(undefined);

interface ListContextValue {
  list: AnalyticsList;
  /** Products already counted as shown in this showing of the list. */
  seen: Set<string>;
}
const ListContext = createContext<ListContextValue | null>(null);

/** A shown product counts after this long at half visible or more. */
const IMPRESSION_DELAY_MS = 1000;
const IMPRESSION_RATIO = 0.5;
/** A page view waits this long at most for the new page's title. */
const TITLE_WAIT_MS = 1000;

export interface AnalyticsProviderProps {
  /** GA4 measurement ID; without it nothing is loaded or sent. */
  measurementId?: string | null;
  /** The store's currency, for events whose items carry none. */
  currency?: string;
  /** Logs events to the console and marks them for GA4 DebugView. */
  debug?: boolean;
  children: ReactNode;
}

function browserStorage(): Pick<Storage, 'getItem' | 'setItem'> | undefined {
  try {
    return typeof window === 'undefined' ? undefined : window.localStorage;
  } catch {
    return undefined;
  }
}

/** `pwa` in an installed app window, else `web`. */
function surface(): string {
  if (typeof window === 'undefined' || !window.matchMedia) return 'web';
  return window.matchMedia('(display-mode: standalone)').matches
    ? 'pwa'
    : 'web';
}

/**
 * Loads GA4 (gtag.js) once in the browser and provides the analytics API below it. Consent is
 * granted by default (no consent banner); page views are sent by `usePageViewTracking`, not
 * by gtag (`send_page_view: false`).
 */
export function AnalyticsProvider({
  measurementId,
  currency = 'UAH',
  debug = false,
  children,
}: AnalyticsProviderProps) {
  const config = useMemo<GA4Config | null>(
    () =>
      measurementId
        ? {
            measurementId,
            gtagConfig: {
              send_page_view: false,
              ...(debug ? { debug_mode: true } : {}),
            },
            consent: {
              ad_storage: 'granted',
              ad_user_data: 'granted',
              ad_personalization: 'granted',
              analytics_storage: 'granted',
            },
            defaultParams: { surface: surface() },
            transactionStorage: browserStorage(),
            // gtag batches and sends with beacons itself; a queue of our own would hold
            // events past a navigation away from the site.
            features: { batching: { enabled: false } },
          }
        : null,
    [measurementId, debug]
  );
  const hooks = useMemo(
    () =>
      debug
        ? {
            onEvent: (payload: { name: string; params?: unknown }) =>
              console.debug('[analytics]', payload.name, payload.params),
          }
        : undefined,
    [debug]
  );

  if (!config) return <>{children}</>;
  return (
    <GAProvider config={config} hooks={hooks}>
      <CoreBridge currency={currency} debug={debug}>
        {children}
      </CoreBridge>
    </GAProvider>
  );
}

function CoreBridge({
  currency,
  debug,
  children,
}: {
  currency: string;
  debug: boolean;
  children: ReactNode;
}) {
  const ga = useContext(GAContext);
  const page = useRef<AnalyticsPageType | null>(null);
  const core = useMemo<AnalyticsCore | null>(
    () =>
      ga
        ? {
            client: ga.client,
            tracker: ga.tracker,
            currency,
            page,
            setPageType: (pageType) => {
              page.current = pageType;
            },
            debug,
          }
        : null,
    [ga, currency, debug]
  );
  return <CoreContext.Provider value={core}>{children}</CoreContext.Provider>;
}

/** The analytics API, with the placement of the nearest `AnalyticsPlacement`. */
export function useAnalytics(): StorefrontAnalytics {
  const core = useContext(CoreContext);
  const placement = useContext(PlacementContext);
  return useMemo(
    () => new StorefrontAnalytics(core, { placement }),
    [core, placement]
  );
}

/** Sets `placement` (header, cart_drawer, pdp_main, ...) of the events sent below it. */
export function AnalyticsPlacement({
  value,
  children,
}: {
  value: string;
  children: ReactNode;
}) {
  return (
    <PlacementContext.Provider value={value}>
      {children}
    </PlacementContext.Provider>
  );
}

/**
 * A list of products on screen. Products below it count as shown once per showing: a new
 * `resetKey` (another page, filters, sort) starts a new showing.
 */
export function AnalyticsListProvider({
  id,
  name,
  categoryId,
  resetKey,
  children,
}: {
  id: string;
  name?: string | null;
  /** The category a category page lists, for products without their own. */
  categoryId?: string | null;
  resetKey?: string | number | null;
  children: ReactNode;
}) {
  const value = useMemo<ListContextValue>(
    () => ({ list: { id, name, categoryId }, seen: new Set() }),
    // A new showing of the list forgets what was seen.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [id, name, categoryId, resetKey]
  );
  return <ListContext.Provider value={value}>{children}</ListContext.Provider>;
}

/** The list around a product card, null outside lists. */
export function useAnalyticsList(): AnalyticsList | null {
  return useContext(ListContext)?.list ?? null;
}

/** The item with the list's category when it has none of its own. */
function inList(
  item: AnalyticsItemInput,
  list: AnalyticsList
): AnalyticsItemInput {
  return item.categoryId || !list.categoryId
    ? item
    : { ...item, categoryId: list.categoryId };
}

/**
 * `select_item` of a product card in the surrounding list (`AnalyticsListProvider`); does
 * nothing outside lists.
 */
export function useSelectItem(): (
  item: AnalyticsItemInput,
  index?: number
) => void {
  const analytics = useAnalytics();
  const listContext = useContext(ListContext);
  return useCallback(
    (item, index) => {
      if (!listContext) return;
      analytics.selectItem(
        inList(item, listContext.list),
        listContext.list,
        index
      );
    },
    [analytics, listContext]
  );
}

/**
 * A ref for a product card in a list: sends `view_item_list` for its product once it has been
 * at least half visible for a second, once per showing of the list.
 */
export function useItemImpression(
  item: AnalyticsItemInput | null | undefined,
  index?: number
): RefCallback<Element> {
  const analytics = useAnalytics();
  const listContext = useContext(ListContext);
  const itemRef = useRef(item);
  const indexRef = useRef(index);
  useLayoutEffect(() => {
    itemRef.current = item;
    indexRef.current = index;
  }, [item, index]);
  const cleanupRef = useRef<(() => void) | null>(null);

  return useCallback(
    (node: Element | null) => {
      cleanupRef.current?.();
      cleanupRef.current = null;
      if (
        !node ||
        !listContext ||
        !analytics.enabled ||
        typeof IntersectionObserver === 'undefined'
      ) {
        return;
      }
      let timer: ReturnType<typeof setTimeout> | undefined;
      const observer = new IntersectionObserver(
        (entries) => {
          const visible = entries.some(
            (entry) =>
              entry.isIntersecting &&
              entry.intersectionRatio >= IMPRESSION_RATIO
          );
          if (visible && timer === undefined) {
            timer = setTimeout(() => {
              timer = undefined;
              const current = itemRef.current;
              if (!current) return;
              observer.disconnect();
              if (listContext.seen.has(current.productId)) return;
              listContext.seen.add(current.productId);
              analytics.viewItemList(
                inList(current, listContext.list),
                listContext.list,
                indexRef.current
              );
            }, IMPRESSION_DELAY_MS);
          } else if (!visible && timer !== undefined) {
            clearTimeout(timer);
            timer = undefined;
          }
        },
        { threshold: [0, IMPRESSION_RATIO] }
      );
      observer.observe(node);
      cleanupRef.current = () => {
        observer.disconnect();
        if (timer !== undefined) clearTimeout(timer);
      };
    },
    [analytics, listContext]
  );
}

/**
 * Sets the page type of every event and sends a page view each time `locationKey` (path and
 * query) changes. The page type is set in a layout effect, which runs before the (passive)
 * effects of the commit, so the events the new page sends from its effects already carry it.
 * The page view waits up to a second for the new page's title.
 */
export function usePageViewTracking(
  locationKey: string | null,
  pageType: AnalyticsPageType | null
): void {
  const core = useContext(CoreContext);
  const analytics = useAnalytics();
  useLayoutEffect(() => {
    if (core && pageType) core.setPageType(pageType);
  }, [core, pageType]);
  const trackedRef = useRef<string | null>(null);
  const previousHrefRef = useRef<string | null>(null);

  useEffect(() => {
    if (!locationKey || !pageType || !analytics.enabled) return;
    if (trackedRef.current === locationKey) return;
    const first = trackedRef.current === null;
    trackedRef.current = locationKey;
    const href = window.location.href;
    const referrer =
      previousHrefRef.current ?? (document.referrer || undefined);
    previousHrefRef.current = href;
    const initialTitle = document.title;

    let sent = false;
    let observer: MutationObserver | null = null;
    let timer: ReturnType<typeof setTimeout> | undefined = undefined;
    const send = () => {
      if (sent) return;
      sent = true;
      observer?.disconnect();
      if (timer !== undefined) clearTimeout(timer);
      analytics.pageView({
        location: href,
        referrer,
        title: window.location.href === href ? document.title : undefined,
      });
    };
    if (first) {
      send();
      return;
    }
    const titleNode = document.querySelector('title');
    if (titleNode && typeof MutationObserver !== 'undefined') {
      observer = new MutationObserver(() => {
        if (document.title !== initialTitle) send();
      });
      observer.observe(titleNode, {
        childList: true,
        characterData: true,
        subtree: true,
      });
    }
    timer = setTimeout(send, TITLE_WAIT_MS);
    // Leaving the page (or a StrictMode remount) sends at once.
    return send;
  }, [locationKey, pageType, analytics]);
}
