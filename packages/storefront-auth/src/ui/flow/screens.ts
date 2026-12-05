import type { ComponentType } from 'react';
import type { SignInScreen } from '../../core/types';
import { CodeScreen, type CodeScreenProps } from '../screens/CodeScreen';
import { ForgotScreen, type ForgotScreenProps } from '../screens/ForgotScreen';
import {
  IdentifyScreen,
  type IdentifyScreenProps,
} from '../screens/IdentifyScreen';
import {
  PasswordScreen,
  type PasswordScreenProps,
} from '../screens/PasswordScreen';
import {
  SocialRedirectScreen,
  VerifyEmailLinkScreen,
  type SocialRedirectScreenProps,
  type VerifyEmailLinkScreenProps,
} from '../screens/ResultScreen';
import { SignUpScreen, type SignUpScreenProps } from '../screens/SignUpScreen';
import {
  SigningInScreen,
  type SigningInScreenProps,
} from '../screens/SigningInScreen';
import type { FlowScreenName } from './navigation';

/**
 * Props of the host's intro: the step before the sign-in that says why it is asked for (save a
 * product to the favourites). A host gives it as `screens.intro` of `AuthFlow`.
 */
export interface AuthIntroScreenProps {
  /** On to the sign-in: on the screen the flow was opened for, or on `screen`. */
  onContinue: (screen?: SignInScreen) => void;
}

/** Props the flow gives the component of each screen. */
export interface AuthFlowScreenProps {
  intro: AuthIntroScreenProps;
  identify: IdentifyScreenProps;
  password: PasswordScreenProps;
  signUp: SignUpScreenProps;
  forgot: ForgotScreenProps;
  code: CodeScreenProps;
  verifyLink: VerifyEmailLinkScreenProps;
  social: SocialRedirectScreenProps;
  signingIn: SigningInScreenProps;
}

/**
 * The component of each screen; a host replaces any of them with `screens` of `AuthFlow`, and
 * adds the intro, which has none of its own.
 */
export type AuthFlowScreens = {
  [Name in FlowScreenName]: ComponentType<AuthFlowScreenProps[Name]>;
};

/** The screen shown and the props of its component. */
export type AuthFlowView = {
  [Name in FlowScreenName]: { name: Name; props: AuthFlowScreenProps[Name] };
}[FlowScreenName];

export const DEFAULT_SCREENS: Omit<AuthFlowScreens, 'intro'> = {
  identify: IdentifyScreen,
  password: PasswordScreen,
  signUp: SignUpScreen,
  forgot: ForgotScreen,
  code: CodeScreen,
  verifyLink: VerifyEmailLinkScreen,
  social: SocialRedirectScreen,
  signingIn: SigningInScreen,
};
