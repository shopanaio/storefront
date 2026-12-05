'use client';

import { useEffect, type ComponentType, type ReactNode } from 'react';
import { AuthIntlProvider } from '../i18n/AuthIntlProvider';
import type { FlowScreenName } from './navigation';
import {
  DEFAULT_SCREENS,
  type AuthFlowScreenProps,
  type AuthFlowScreens,
  type AuthFlowView,
} from './screens';
import {
  useAuthFlow,
  type AuthFlowNavigation,
  type AuthFlowOptions,
} from './useAuthFlow';

export interface AuthFlowProps extends Omit<AuthFlowOptions, 'intro'> {
  /** Header of the container (back, close, logo), given the navigation of the flow. */
  renderHeader?: (navigation: AuthFlowNavigation) => ReactNode;
  /**
   * Components of its own for some screens; they get the same props as the default ones.
   * `intro` adds the host's step before the sign-in: the flow opens on it.
   */
  screens?: Partial<AuthFlowScreens>;
  /** Called with the screen the flow shows, on the first and on every change. */
  onScreenChange?: (name: FlowScreenName) => void;
}

/**
 * The whole headless sign-in in one component: `useAuthFlow()` picks the screen and its props,
 * the same in a dialog, a drawer and inline; this renders it with the component of that screen.
 */
export function AuthFlow(props: AuthFlowProps) {
  return (
    <AuthIntlProvider>
      <AuthFlowScreens {...props} />
    </AuthIntlProvider>
  );
}

function AuthFlowScreens({
  renderHeader,
  screens,
  onScreenChange,
  ...options
}: AuthFlowProps) {
  const { view, navigation } = useAuthFlow({
    ...options,
    intro: Boolean(screens?.intro),
  });
  useEffect(() => {
    onScreenChange?.(view.name);
  }, [view.name, onScreenChange]);
  return (
    // A host may render the flow inside its own form (the checkout) or portal it out of one:
    // the submits of the sign-in never reach the host's form.
    <div
      style={{ display: 'contents' }}
      onSubmit={(event) => event.stopPropagation()}
    >
      {renderHeader?.(navigation)}
      <FlowView view={view} screens={screens} />
    </div>
  );
}

function FlowView({
  view,
  screens,
}: {
  view: AuthFlowView;
  screens: Partial<AuthFlowScreens> | undefined;
}) {
  // The intro is shown only when the host gave it (`intro` of `useAuthFlow`).
  const defaults: Partial<AuthFlowScreens> = DEFAULT_SCREENS;
  const Screen = (screens?.[view.name] ?? defaults[view.name]) as ComponentType<
    AuthFlowScreenProps[FlowScreenName]
  >;
  return <Screen {...view.props} />;
}
