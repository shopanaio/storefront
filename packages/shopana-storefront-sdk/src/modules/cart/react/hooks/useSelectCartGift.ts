'use client';

import { useMutation } from '@apollo/client/react';
import { SdkSelectCartGiftMutationDocument } from '../../../../graphql/apollo/generated/operations';
import type { model } from '../../../../model/namespace';
import {
  cartUserError,
  missingCheckoutError,
  settleCartMutation,
} from '../../core/errors';
import { mapShopanaCheckoutToEntityCart } from '../../core/mappers/mapShopanaToEntityCart';
import type { MutationOptions } from '../../core/types';
import { useCartSetters } from '../context/CartContext';
import { useCartIdOnly } from './useCartSelectors';

export interface SelectCartGiftInput {
  /** The promotion, as `cart.gifts[].promotionId` gives it. */
  promotionId: string;
  /** The variant to take as the gift; null or omitted lets the promotion choose it. */
  purchasableId?: string | null;
}

/**
 * Chooses the gift of a promotion (`checkoutGiftSelect`). It is also the only way to return a
 * gift the buyer removed: a removed gift stays declined, whatever is added to the cart, until
 * it is chosen again. The gift line is not predicted; it comes with the answer.
 *
 * Resolves with the confirmed cart, or null when there is no cart. Rejects only with
 * `CartMutationError`, e.g. `CHECKOUT_GIFT_NOT_AVAILABLE` for a variant that is not a gift of
 * the promotion or is out of stock.
 */
const useSelectCartGift = () => {
  const { setCartKey, enqueueMutation } = useCartSetters();
  const cartId = useCartIdOnly();
  const [commit, { loading }] = useMutation(SdkSelectCartGiftMutationDocument);

  const selectGift = async (
    { promotionId, purchasableId = null }: SelectCartGiftInput,
    options?: MutationOptions<model.Cart | null>
  ): Promise<model.Cart | null> => {
    if (!cartId) {
      console.warn('[useSelectCartGift] No cart to choose the gift in');
      return null;
    }
    return settleCartMutation(
      enqueueMutation(
        async () => {
          const { data } = await commit({
            variables: {
              input: { checkoutId: cartId, promotionId, purchasableId },
            },
          });
          const payload = data?.checkoutGiftSelect;
          if (payload?.userErrors.length) {
            throw cartUserError(payload.userErrors);
          }
          if (!payload?.checkout) {
            throw missingCheckoutError('checkoutGiftSelect');
          }
          setCartKey(payload.checkout);
          return mapShopanaCheckoutToEntityCart(payload.checkout);
        },
        { lines: 'all' }
      ),
      options
    );
  };
  return { selectGift, loading };
};

export default useSelectCartGift;
