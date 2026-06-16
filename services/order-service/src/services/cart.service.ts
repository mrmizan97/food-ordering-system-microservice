// Block C — server-side cart business logic.
//
// One active cart per (customerId) — enforced procedurally: the active-cart
// lookup filters on convertedAt IS NULL, and checkout stamps convertedAt
// inside the same tx as the Order create, so a fresh add after checkout
// starts a new cart.
//
// "One restaurant per cart" is the foodpanda invariant: adding an item from
// a different restaurant returns 409. The controller can opt into "clear and
// switch" by passing ?force=true (handled here via the `force` flag).
import type { Prisma } from '@prisma/client'
import { prisma } from '../config/db'
import type { AddCartItemInput } from '../schemas/cart.schema'
import { Conflict, NotFound, BadRequest } from '../utils/http-error'

interface AddItemOptions {
  /** clear the cart if the menu item belongs to a different restaurant */
  force?: boolean
}

async function findActiveCart(customerId: number, tx: Prisma.TransactionClient = prisma as unknown as Prisma.TransactionClient) {
  return tx.cart.findFirst({
    where: { customerId, convertedAt: null },
    include: { items: true },
  })
}

export const cartService = {
  // GET /cart — returns the active cart (or an empty {customerId, items: []} envelope)
  async getMine(customerId: number) {
    const cart = await findActiveCart(customerId)
    return (
      cart ?? {
        id: null,
        customerId,
        restaurantId: null,
        items: [] as Array<{ id: number; menuItemId: number; quantity: number }>,
        convertedAt: null,
      }
    )
  },

  async addItem(customerId: number, input: AddCartItemInput, opts: AddItemOptions = {}) {
    return prisma.$transaction(async (tx) => {
      let cart = await findActiveCart(customerId, tx)

      if (cart && cart.restaurantId !== input.restaurantId) {
        if (!opts.force) {
          throw Conflict(
            'cart holds items from a different restaurant; pass ?force=true to clear it',
          )
        }
        // force=true → wipe the existing cart and start fresh under the new restaurant.
        await tx.cart.delete({ where: { id: cart.id } })
        cart = null
      }

      if (!cart) {
        cart = await tx.cart.create({
          data: { customerId, restaurantId: input.restaurantId },
          include: { items: true },
        })
      }

      // upsert so a second add of the same menuItem bumps the quantity rather
      // than violating the (cartId, menuItemId) unique index.
      await tx.cartItem.upsert({
        where: { cartId_menuItemId: { cartId: cart.id, menuItemId: input.menuItemId } },
        create: { cartId: cart.id, menuItemId: input.menuItemId, quantity: input.quantity },
        update: { quantity: { increment: input.quantity } },
      })

      return tx.cart.findUnique({ where: { id: cart.id }, include: { items: true } })
    })
  },

  async updateItem(customerId: number, itemId: number, quantity: number) {
    return prisma.$transaction(async (tx) => {
      const item = await tx.cartItem.findUnique({
        where: { id: itemId },
        include: { cart: true },
      })
      if (!item || item.cart.customerId !== customerId || item.cart.convertedAt !== null) {
        throw NotFound('cart item not found')
      }
      if (quantity === 0) {
        await tx.cartItem.delete({ where: { id: itemId } })
      } else {
        await tx.cartItem.update({ where: { id: itemId }, data: { quantity } })
      }
      return tx.cart.findUnique({ where: { id: item.cartId }, include: { items: true } })
    })
  },

  async removeItem(customerId: number, itemId: number) {
    return this.updateItem(customerId, itemId, 0)
  },

  async clear(customerId: number) {
    const cart = await findActiveCart(customerId)
    if (!cart) return null
    return prisma.cart.delete({ where: { id: cart.id } })
  },

  /**
   * Reads the active cart, validates it has items, and returns the data the
   * order-service needs to build an Order. The actual Order create + outbox
   * enqueue + cart-conversion stamp run inside ordersService.createFromCart so
   * they're all in one Prisma tx.
   */
  async readForCheckout(customerId: number) {
    const cart = await findActiveCart(customerId)
    if (!cart) throw NotFound('no active cart')
    if (cart.items.length === 0) throw BadRequest('cart is empty')
    return cart
  },
}
