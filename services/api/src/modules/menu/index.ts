import type { FastifyInstance } from 'fastify';
import { CreateMenuItemSchema, UpdateMenuItemSchema, rooms } from '@rms/shared';
import type { MenuItem } from '@rms/shared';
import type { AppContext } from '../../context.js';
import { newId, sendError } from '../../context.js';

export function registerMenuRoutes(app: FastifyInstance, ctx: AppContext): void {
  app.get('/v1/menu', async () => {
    const categories = [...ctx.store.categories.values()]
      .filter((c) => c.active)
      .sort((a, b) => a.sortOrder - b.sortOrder);
    const items = [...ctx.store.menuItems.values()].sort((a, b) => a.sortOrder - b.sortOrder);
    return { categories, items, currency: ctx.config.currency, taxRateBps: ctx.config.taxRateBps };
  });

  app.post('/v1/menu/items', async (req, reply) => {
    const parsed = CreateMenuItemSchema.safeParse(req.body);
    if (!parsed.success) {
      return sendError(reply, 400, 'VALIDATION_ERROR', parsed.error.issues[0]?.message ?? 'Invalid menu item');
    }
    if (!ctx.store.categories.has(parsed.data.categoryId)) {
      return sendError(reply, 400, 'CATEGORY_NOT_FOUND', 'Category does not exist');
    }
    const now = new Date().toISOString();
    const item: MenuItem = {
      id: newId('item'),
      branchId: ctx.config.branchId,
      categoryId: parsed.data.categoryId,
      name: parsed.data.name,
      description: parsed.data.description,
      priceMinor: parsed.data.priceMinor,
      station: parsed.data.station,
      prepTimeMin: parsed.data.prepTimeMin,
      dietaryTags: parsed.data.dietaryTags,
      modifierGroups: [],
      isAvailable: parsed.data.isAvailable,
      imageUrl: parsed.data.imageUrl ?? null,
      sortOrder: ctx.store.menuItems.size + 1,
      createdAt: now,
      updatedAt: now,
    };
    ctx.store.menuItems.set(item.id, item);
    ctx.realtime.broadcastAll('menu.updated', { item });
    return reply.code(201).send({ item });
  });

  app.patch('/v1/menu/items/:id', async (req, reply) => {
    const { id } = req.params as { id: string };
    const item = ctx.store.menuItems.get(id);
    if (!item) return sendError(reply, 404, 'MENU_ITEM_NOT_FOUND', 'Menu item not found');

    const parsed = UpdateMenuItemSchema.safeParse(req.body);
    if (!parsed.success) {
      return sendError(reply, 400, 'VALIDATION_ERROR', parsed.error.issues[0]?.message ?? 'Invalid update');
    }

    const prevAvailability = item.isAvailable;
    Object.assign(item, parsed.data, { updatedAt: new Date().toISOString() });

    if (parsed.data.isAvailable !== undefined && parsed.data.isAvailable !== prevAvailability) {
      ctx.realtime.emit(
        [rooms.displayMenu(), rooms.station(item.station), rooms.opsManagers(), rooms.opsRunners()],
        'menu.availability_changed',
        { itemId: item.id, name: item.name, isAvailable: item.isAvailable },
      );
    }
    ctx.realtime.broadcastAll('menu.updated', { item });
    return { item };
  });
}
