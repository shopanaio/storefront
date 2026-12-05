/**
 * The custom events of storefronts: name → parameters. Standard GA4 ecommerce events
 * (`view_item`, `add_to_cart`, `purchase`, ...) have their own methods on
 * `StorefrontAnalytics`; everything a theme tracks besides them is listed here, so a typo in
 * an event or a parameter fails to compile.
 *
 * Parameter names never contain `auth`, `card`, `token`, `session_id`, `password` or
 * `secret`: `@shopana/ga` drops such keys. Values never carry what a person typed (messages,
 * reviews, addresses, phones), only facts, codes and lengths.
 */

type Value = string | number | boolean | null | undefined;
/** An event without parameters of its own. */
type NoParams = Record<never, never>;

export interface CustomEvents {
  // Navigation and home
  menu_click: {
    menu: 'header' | 'mega_menu' | 'footer' | 'logo';
    menu_item?: string;
    link_url?: string;
  };
  breadcrumb_click: { level: number; link_url?: string };
  category_tile_click: {
    shopana_category_id?: string;
    category_name?: string;
    link_url?: string;
  };
  brand_click: { vendor_handle: string };
  pet_chooser_select: { pet_species: string };
  view_all_click: { item_list_id: string; link_url?: string };
  select_content: {
    content_type: 'article' | 'page' | 'policy';
    item_id: string;
  };
  contact_click: {
    channel: 'phone' | 'email' | 'messenger' | 'map' | string;
    link_url?: string;
  };

  // Search
  search_open: NoParams;
  search_suggestion_click: {
    suggestion_type: string;
    index?: number;
    search_term?: string;
  };
  voice_search_start: NoParams;
  voice_search_result: { result: 'recognized' | 'empty' | 'error' };
  search_all_click: { search_term: string };

  // Listings
  view_category: { shopana_category_id: string; category_name?: string };
  filter_drawer_open: { item_list_id?: string };
  filter_apply: {
    filter_name: string;
    filter_value?: string;
    active_filters_count?: number;
    item_list_id?: string;
  };
  filter_remove: {
    filter_name: string;
    filter_value?: string;
    item_list_id?: string;
  };
  filters_clear: { item_list_id?: string };
  sort_change: { sort: string; item_list_id?: string };
  list_load_more: { page: number; item_list_id?: string };
  add_to_compare: { shopana_product_id: string; item_list_id?: string };
  remove_from_compare: { shopana_product_id: string };

  // Product page
  variant_select: {
    shopana_product_id: string;
    option_name?: string;
    option_value?: string;
    item_variant?: string;
  };
  quantity_change: { shopana_product_id?: string; quantity: number };
  gallery_interaction: {
    action: 'swipe' | 'zoom' | 'fullscreen' | 'video_play' | 'thumbnail';
    index?: number;
    shopana_product_id?: string;
  };
  product_section_expand: { section: string; shopana_product_id?: string };
  out_of_stock_view: { shopana_product_id: string; item_variant?: string };
  loyalty_info_view: { points?: number; shopana_product_id?: string };
  remove_from_wishlist: { shopana_product_id: string };

  // Reviews and questions
  reviews_view: {
    shopana_product_id: string;
    reviews_count?: number;
    rating?: number;
  };
  review_sort_change: { sort: string };
  reviews_load_more: { page: number };
  review_media_open: { index?: number };
  review_start: NoParams;
  review_submit: {
    result: 'success' | 'error';
    rating?: number;
    has_media?: boolean;
  };
  review_helpful_vote: { vote: 'up' | 'down' | string };
  review_report: { reason?: string };
  question_start: NoParams;
  question_submit: { result: 'success' | 'error' };

  // Cart
  cart_open: NoParams;
  promo_code_apply: {
    coupon: string;
    result: 'applied' | 'rejected';
    error_code?: string;
  };
  promo_code_remove: { coupon: string };
  promotion_progress_view: { promotion_id: string; remaining_value?: number };
  cart_notice_view: { notice_type: string };
  loyalty_earning_view: { points?: number };

  // Checkout
  checkout_section_complete: {
    section:
      | 'contact'
      | 'recipient'
      | 'delivery'
      | 'address'
      | 'payment'
      | 'loyalty'
      | 'promo'
      | 'comment';
  };
  loyalty_points_apply: { points?: number; value?: number };
  checkout_validation_error: {
    section?: string;
    field?: string;
    error_code?: string;
  };
  order_submit: { payment_type?: string; value?: number; currency?: string };
  payment_redirect: { provider: string };
  payment_failed: { provider?: string; reason?: string };

  // Sign-in
  login_prompt_view: { trigger: string };
  login_step_view: {
    step:
      | 'identify'
      | 'code'
      | 'password'
      | 'sign_up'
      | 'forgot'
      | 'reset'
      | 'email_verification'
      | string;
  };
  login_error: { step?: string; error_code?: string };
  password_reset_request: NoParams;
  password_reset_complete: NoParams;
  account_link: { provider: string };
  logout: NoParams;

  // Account
  account_section_view: { section: string };
  loyalty_points_view: { points?: number };

  // Assistant
  assistant_open: { entry_point: string };
  assistant_message_send: {
    input_method: 'text' | 'voice';
    has_image?: boolean;
    message_length?: number;
    turn_index?: number;
  };
  assistant_answer_view: {
    duration_ms?: number;
    has_products?: boolean;
    tools_count?: number;
  };
  assistant_fast_answer_select: { kind: string; value?: string };
  assistant_question_answer: { question_kind?: string };
  assistant_view_all_click: { selection_id?: string };
  assistant_link_click: { link_type?: string; link_url?: string };
  assistant_chat_new: NoParams;
  assistant_chat_switch: NoParams;
  assistant_cart_open: NoParams;
  assistant_error: { error_code?: string };

  // Content
  newsletter_confirm: { result: 'success' | 'error' | string };

  // Technical
  consent_update: {
    analytics: 'granted' | 'denied';
    ads: 'granted' | 'denied';
  };
  web_vitals: {
    metric: 'LCP' | 'INP' | 'CLS' | 'FCP' | 'TTFB';
    value: number;
    rating?: string;
  };
}

export type CustomEventName = keyof CustomEvents;

/** Parameters every custom event may carry besides its own. */
export interface CommonEventParams {
  /** Where on the page the action happened: header, cart_drawer, pdp_main, ... */
  placement?: string;
  [key: string]: Value;
}

/** Store page types sent as `page_type`. */
export type AnalyticsPageType =
  | 'home'
  | 'product'
  | 'category'
  | 'collection'
  | 'list_collections'
  | 'vendor'
  | 'selection'
  | 'search'
  | 'blog'
  | 'article'
  | 'page'
  | 'policy'
  | 'cart'
  | 'checkout'
  | 'checkout_return'
  | 'account'
  | 'newsletter_confirm'
  | 'not_found';
