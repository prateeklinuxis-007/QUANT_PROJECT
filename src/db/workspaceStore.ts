import { and, desc, eq } from 'drizzle-orm';
import { db } from './index.ts';
import { appIntegrations, brokerHoldings, researchNotes, users, workspaceBookmarks } from './schema.ts';

export async function getOrCreateUser(uid: string, email: string, displayName?: string | null) {
  try {
    const result = await db
      .insert(users)
      .values({
        uid,
        email,
        displayName: displayName ?? null,
      })
      .onConflictDoUpdate({
        target: users.uid,
        set: {
          email,
          displayName: displayName ?? null,
        },
      })
      .returning();
    return result[0];
  } catch (error) {
    console.error('Database user upsert failed:', error);
    throw new Error('Database query failed. Please try again later.', { cause: error });
  }
}

export async function getNotesForFirebaseUid(uid: string) {
  try {
    return await db
      .select({
        id: researchNotes.id,
        symbol: researchNotes.symbol,
        title: researchNotes.title,
        content: researchNotes.content,
        docId: researchNotes.docId,
        createdAt: researchNotes.createdAt,
        updatedAt: researchNotes.updatedAt,
      })
      .from(researchNotes)
      .innerJoin(users, eq(researchNotes.userId, users.id))
      .where(eq(users.uid, uid))
      .orderBy(desc(researchNotes.updatedAt));
  } catch (error) {
    console.error('Database notes fetch failed:', error);
    throw new Error('Database query failed. Please try again later.', { cause: error });
  }
}

export async function createNoteForFirebaseUid(
  uid: string,
  email: string,
  displayName: string | null | undefined,
  input: { symbol: string; title: string; content: string; docId?: string | null }
) {
  try {
    const user = await getOrCreateUser(uid, email, displayName);
    const [created] = await db
      .insert(researchNotes)
      .values({
        userId: user.id,
        symbol: input.symbol.trim().toUpperCase(),
        title: input.title.trim(),
        content: input.content,
        docId: input.docId ?? null,
      })
      .returning();
    return created;
  } catch (error) {
    console.error('Database note insert failed:', error);
    throw new Error('Database query failed. Please try again later.', { cause: error });
  }
}

export async function updateNoteForFirebaseUid(
  uid: string,
  noteId: number,
  input: { symbol?: string; title?: string; content?: string; docId?: string | null }
) {
  try {
    const [user] = await db.select().from(users).where(eq(users.uid, uid));
    if (!user) return null;
    const patch: Record<string, unknown> = { updatedAt: new Date() };
    if (typeof input.symbol === 'string') patch.symbol = input.symbol.trim().toUpperCase();
    if (typeof input.title === 'string') patch.title = input.title.trim();
    if (typeof input.content === 'string') patch.content = input.content;
    if (input.docId !== undefined) patch.docId = input.docId;

    const [updated] = await db
      .update(researchNotes)
      .set(patch)
      .where(and(eq(researchNotes.id, noteId), eq(researchNotes.userId, user.id)))
      .returning();
    return updated ?? null;
  } catch (error) {
    console.error('Database note update failed:', error);
    throw new Error('Database query failed. Please try again later.', { cause: error });
  }
}

export async function deleteNoteForFirebaseUid(uid: string, noteId: number): Promise<boolean> {
  try {
    const [user] = await db.select().from(users).where(eq(users.uid, uid));
    if (!user) return false;
    const deleted = await db
      .delete(researchNotes)
      .where(and(eq(researchNotes.id, noteId), eq(researchNotes.userId, user.id)))
      .returning({ id: researchNotes.id });
    return deleted.length > 0;
  } catch (error) {
    console.error('Database note delete failed:', error);
    throw new Error('Database query failed. Please try again later.', { cause: error });
  }
}

export async function getBookmarksForFirebaseUid(uid: string) {
  try {
    return await db
      .select({
        id: workspaceBookmarks.id,
        itemType: workspaceBookmarks.itemType,
        externalId: workspaceBookmarks.externalId,
        title: workspaceBookmarks.title,
        symbol: workspaceBookmarks.symbol,
        createdAt: workspaceBookmarks.createdAt,
      })
      .from(workspaceBookmarks)
      .innerJoin(users, eq(workspaceBookmarks.userId, users.id))
      .where(eq(users.uid, uid))
      .orderBy(desc(workspaceBookmarks.createdAt));
  } catch (error) {
    console.error('Database bookmarks fetch failed:', error);
    throw new Error('Database query failed. Please try again later.', { cause: error });
  }
}

export async function addBookmarkForFirebaseUid(
  uid: string,
  email: string,
  displayName: string | null | undefined,
  input: { itemType: 'doc' | 'task' | 'email'; externalId: string; title: string; symbol?: string | null }
) {
  try {
    const user = await getOrCreateUser(uid, email, displayName);
    const [created] = await db
      .insert(workspaceBookmarks)
      .values({
        userId: user.id,
        itemType: input.itemType,
        externalId: input.externalId,
        title: input.title,
        symbol: input.symbol ? input.symbol.trim().toUpperCase() : null,
      })
      .returning();
    return created;
  } catch (error) {
    console.error('Database bookmark insert failed:', error);
    throw new Error('Database query failed. Please try again later.', { cause: error });
  }
}

export async function deleteBookmarkForFirebaseUid(uid: string, bookmarkId: number): Promise<boolean> {
  try {
    const [user] = await db.select().from(users).where(eq(users.uid, uid));
    if (!user) return false;
    const deleted = await db
      .delete(workspaceBookmarks)
      .where(and(eq(workspaceBookmarks.id, bookmarkId), eq(workspaceBookmarks.userId, user.id)))
      .returning({ id: workspaceBookmarks.id });
    return deleted.length > 0;
  } catch (error) {
    console.error('Database bookmark delete failed:', error);
    throw new Error('Database query failed. Please try again later.', { cause: error });
  }
}

// ---------- Broker Holdings (Groww, Zerodha, Upstox, MS Forms, Manual) ----------
export interface BrokerHoldingInput {
  broker: 'zerodha' | 'groww' | 'upstox' | 'ms_forms' | 'manual';
  symbol: string;
  yahooSymbol: string;
  companyName: string;
  exchange: string;
  currency: string;
  quantity: number;
  avgCost: number;
  assetClass?: string;
  notes?: string | null;
}

export async function getHoldingsForFirebaseUid(uid: string) {
  try {
    return await db
      .select({
        id: brokerHoldings.id,
        broker: brokerHoldings.broker,
        symbol: brokerHoldings.symbol,
        yahooSymbol: brokerHoldings.yahooSymbol,
        companyName: brokerHoldings.companyName,
        exchange: brokerHoldings.exchange,
        currency: brokerHoldings.currency,
        quantity: brokerHoldings.quantity,
        avgCost: brokerHoldings.avgCost,
        assetClass: brokerHoldings.assetClass,
        notes: brokerHoldings.notes,
        updatedAt: brokerHoldings.updatedAt,
      })
      .from(brokerHoldings)
      .innerJoin(users, eq(brokerHoldings.userId, users.id))
      .where(eq(users.uid, uid))
      .orderBy(desc(brokerHoldings.updatedAt));
  } catch (error) {
    console.error('Database broker holdings fetch failed:', error);
    throw new Error('Database query failed. Please try again later.', { cause: error });
  }
}

export async function upsertHoldingsForFirebaseUid(
  uid: string,
  email: string,
  displayName: string | null | undefined,
  items: BrokerHoldingInput[],
  replaceSameBroker = false
) {
  try {
    const user = await getOrCreateUser(uid, email, displayName);
    if (items.length === 0) return [];
    const existing = await db
      .select()
      .from(brokerHoldings)
      .where(eq(brokerHoldings.userId, user.id));

    if (replaceSameBroker) {
      const targetBroker = items[0].broker;
      await db
        .delete(brokerHoldings)
        .where(and(eq(brokerHoldings.userId, user.id), eq(brokerHoldings.broker, targetBroker)));
    }

    const saved = [];
    for (const item of items) {
      const cleanSym = item.symbol.trim().toUpperCase().slice(0, 32);
      const match = !replaceSameBroker
        ? existing.find((e) => e.symbol === cleanSym && e.broker === item.broker)
        : undefined;
      if (match) {
        const [updated] = await db
          .update(brokerHoldings)
          .set({
            yahooSymbol: item.yahooSymbol.trim().toUpperCase().slice(0, 36),
            companyName: item.companyName.trim().slice(0, 120),
            exchange: item.exchange.trim().toUpperCase().slice(0, 20),
            currency: item.currency.trim().toUpperCase().slice(0, 8),
            quantity: Number(item.quantity),
            avgCost: Number(item.avgCost),
            assetClass: (item.assetClass || 'EQUITY').slice(0, 32),
            notes: item.notes ?? null,
            updatedAt: new Date(),
          })
          .where(and(eq(brokerHoldings.id, match.id), eq(brokerHoldings.userId, user.id)))
          .returning();
        if (updated) saved.push(updated);
      } else {
        const [created] = await db
          .insert(brokerHoldings)
          .values({
            userId: user.id,
            broker: item.broker,
            symbol: cleanSym,
            yahooSymbol: item.yahooSymbol.trim().toUpperCase().slice(0, 36),
            companyName: item.companyName.trim().slice(0, 120),
            exchange: item.exchange.trim().toUpperCase().slice(0, 20),
            currency: item.currency.trim().toUpperCase().slice(0, 8),
            quantity: Number(item.quantity),
            avgCost: Number(item.avgCost),
            assetClass: (item.assetClass || 'EQUITY').slice(0, 32),
            notes: item.notes ?? null,
          })
          .returning();
        if (created) saved.push(created);
      }
    }
    return saved;
  } catch (error) {
    console.error('Database broker holdings upsert failed:', error);
    throw new Error('Database query failed. Please try again later.', { cause: error });
  }
}

export async function deleteHoldingForFirebaseUid(uid: string, holdingId: number): Promise<boolean> {
  try {
    const [user] = await db.select().from(users).where(eq(users.uid, uid));
    if (!user) return false;
    const deleted = await db
      .delete(brokerHoldings)
      .where(and(eq(brokerHoldings.id, holdingId), eq(brokerHoldings.userId, user.id)))
      .returning({ id: brokerHoldings.id });
    return deleted.length > 0;
  } catch (error) {
    console.error('Database broker holding delete failed:', error);
    throw new Error('Database query failed. Please try again later.', { cause: error });
  }
}

// ---------- App Integrations & Outbound Webhooks (Slack, Discord, MS Teams, n8n, Zapier) ----------
export async function getIntegrationsForFirebaseUid(uid: string) {
  try {
    return await db
      .select({
        id: appIntegrations.id,
        appType: appIntegrations.appType,
        label: appIntegrations.label,
        endpointUrl: appIntegrations.endpointUrl,
        eventScope: appIntegrations.eventScope,
        enabled: appIntegrations.enabled,
        lastTriggeredAt: appIntegrations.lastTriggeredAt,
        createdAt: appIntegrations.createdAt,
      })
      .from(appIntegrations)
      .innerJoin(users, eq(appIntegrations.userId, users.id))
      .where(eq(users.uid, uid))
      .orderBy(desc(appIntegrations.createdAt));
  } catch (error) {
    console.error('Database app integrations fetch failed:', error);
    throw new Error('Database query failed. Please try again later.', { cause: error });
  }
}

export async function createIntegrationForFirebaseUid(
  uid: string,
  email: string,
  displayName: string | null | undefined,
  input: {
    appType: 'slack' | 'discord' | 'n8n' | 'msteams' | 'ms_forms' | 'webhook';
    label: string;
    endpointUrl: string;
    eventScope?: string;
  }
) {
  try {
    const user = await getOrCreateUser(uid, email, displayName);
    const [created] = await db
      .insert(appIntegrations)
      .values({
        userId: user.id,
        appType: input.appType,
        label: input.label.trim().slice(0, 120),
        endpointUrl: input.endpointUrl.trim().slice(0, 1024),
        eventScope: (input.eventScope || 'alerts_and_summary').slice(0, 64),
        enabled: true,
      })
      .returning();
    return created;
  } catch (error) {
    console.error('Database app integration insert failed:', error);
    throw new Error('Database query failed. Please try again later.', { cause: error });
  }
}

export async function markIntegrationTriggered(uid: string, integrationId: number) {
  try {
    const [user] = await db.select().from(users).where(eq(users.uid, uid));
    if (!user) return;
    await db
      .update(appIntegrations)
      .set({ lastTriggeredAt: new Date() })
      .where(and(eq(appIntegrations.id, integrationId), eq(appIntegrations.userId, user.id)));
  } catch (error) {
    console.error('Database app integration trigger update failed:', error);
  }
}

export async function deleteIntegrationForFirebaseUid(uid: string, integrationId: number): Promise<boolean> {
  try {
    const [user] = await db.select().from(users).where(eq(users.uid, uid));
    if (!user) return false;
    const deleted = await db
      .delete(appIntegrations)
      .where(and(eq(appIntegrations.id, integrationId), eq(appIntegrations.userId, user.id)))
      .returning({ id: appIntegrations.id });
    return deleted.length > 0;
  } catch (error) {
    console.error('Database app integration delete failed:', error);
    throw new Error('Database query failed. Please try again later.', { cause: error });
  }
}

