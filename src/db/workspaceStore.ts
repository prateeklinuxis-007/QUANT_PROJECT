import crypto from 'crypto';
import { and, count, desc, eq } from 'drizzle-orm';
import {
  decryptSecretJson,
  encryptSecretJson,
  hashPassword,
  isAdminEmail,
  maskSecretValue,
  normalizeEmail,
  resolveRoleForEmail,
  verifyPassword,
} from '../lib/security.ts';
import { db } from './index.ts';
import {
  appIntegrations,
  brokerCredentials,
  brokerHoldings,
  researchNotes,
  users,
  workspaceBookmarks,
} from './schema.ts';

export type BrokerProviderId = 'zerodha' | 'upstox' | 'dhan' | 'groww' | 'alphavantage' | 'finnhub';

export function serializePublicUser(row: typeof users.$inferSelect) {
  const effectiveRole = resolveRoleForEmail(row.email);
  return {
    id: row.id,
    uid: row.uid,
    email: row.email,
    displayName: row.fullName || row.displayName || row.email.split('@')[0],
    fullName: row.fullName ?? row.displayName ?? '',
    age: row.age ?? null,
    country: row.country ?? '',
    bio: row.bio ?? '',
    preferredMarket: row.preferredMarket ?? 'ALL',
    preferredCurrency: row.preferredCurrency ?? 'INR',
    role: effectiveRole,
    authProvider: row.authProvider,
    hasPassword: Boolean(row.passwordHash),
    isActive: row.isActive,
    lastLoginAt: row.lastLoginAt,
    createdAt: row.createdAt,
  };
}

export async function getOrCreateUser(uid: string, email: string, displayName?: string | null) {
  try {
    const cleanEmail = normalizeEmail(email);
    const role = resolveRoleForEmail(cleanEmail);
    const existingByUid = await db.select().from(users).where(eq(users.uid, uid));
    if (existingByUid[0]) {
      const [updated] = await db
        .update(users)
        .set({
          email: cleanEmail,
          displayName: existingByUid[0].displayName ?? displayName ?? null,
          fullName: existingByUid[0].fullName ?? displayName ?? null,
          role,
          lastLoginAt: new Date(),
        })
        .where(eq(users.id, existingByUid[0].id))
        .returning();
      return updated;
    }

    // If user previously registered with password for the same email, link Google safely while preserving profile
    const existingByEmail = await db.select().from(users).where(eq(users.email, cleanEmail));
    if (existingByEmail[0]) {
      const [linked] = await db
        .update(users)
        .set({
          displayName: existingByEmail[0].displayName ?? displayName ?? null,
          fullName: existingByEmail[0].fullName ?? displayName ?? null,
          role,
          authProvider: existingByEmail[0].passwordHash ? 'both' : 'google',
          lastLoginAt: new Date(),
        })
        .where(eq(users.id, existingByEmail[0].id))
        .returning();
      return linked;
    }

    const [created] = await db
      .insert(users)
      .values({
        uid,
        email: cleanEmail,
        displayName: displayName ?? null,
        fullName: displayName ?? null,
        role,
        authProvider: 'google',
        isActive: true,
        lastLoginAt: new Date(),
      })
      .returning();
    return created;
  } catch (error) {
    console.error('Database user upsert failed:', error);
    throw new Error('Database query failed. Please try again later.', { cause: error });
  }
}

export async function getUserByUid(uid: string) {
  const [row] = await db.select().from(users).where(eq(users.uid, uid));
  return row ?? null;
}

export async function getUserByEmail(email: string) {
  const [row] = await db.select().from(users).where(eq(users.email, normalizeEmail(email)));
  return row ?? null;
}

export async function registerPasswordUser(input: {
  email: string;
  password: string;
  fullName: string;
  age?: number | null;
  country?: string | null;
  preferredMarket?: string | null;
  preferredCurrency?: string | null;
}) {
  const cleanEmail = normalizeEmail(input.email);
  if (isAdminEmail(cleanEmail)) {
    throw new Error('Administrator account must sign in with Google first, then optionally set a password in Account Settings.');
  }
  const existing = await getUserByEmail(cleanEmail);
  if (existing) {
    throw new Error('An account with this email already exists. Please sign in with your password or Google.');
  }

  const uid = `usr_${crypto.randomUUID().replace(/-/g, '')}`;
  const [created] = await db
    .insert(users)
    .values({
      uid,
      email: cleanEmail,
      displayName: input.fullName.trim(),
      fullName: input.fullName.trim(),
      age: input.age ?? null,
      country: input.country?.trim() || null,
      preferredMarket: input.preferredMarket || 'ALL',
      preferredCurrency: input.preferredCurrency || 'INR',
      role: resolveRoleForEmail(cleanEmail),
      authProvider: 'password',
      passwordHash: hashPassword(input.password),
      isActive: true,
      lastLoginAt: new Date(),
    })
    .returning();
  return created;
}

export async function authenticatePasswordUser(email: string, password: string) {
  const row = await getUserByEmail(email);
  if (!row || !row.passwordHash) {
    throw new Error('Invalid email or password.');
  }
  if (!verifyPassword(password, row.passwordHash)) {
    throw new Error('Invalid email or password.');
  }
  if (!row.isActive) {
    throw new Error('This account has been suspended by an administrator.');
  }
  const role = resolveRoleForEmail(row.email);
  const [updated] = await db
    .update(users)
    .set({ lastLoginAt: new Date(), role })
    .where(eq(users.id, row.id))
    .returning();
  return updated;
}

export async function updateUserProfile(
  uid: string,
  patch: {
    fullName?: string;
    age?: number | null;
    country?: string | null;
    bio?: string | null;
    preferredMarket?: string;
    preferredCurrency?: string;
  }
) {
  const existing = await getUserByUid(uid);
  if (!existing) throw new Error('User account not found.');
  const updates: Record<string, unknown> = {};
  if (typeof patch.fullName === 'string') {
    const clean = patch.fullName.trim().slice(0, 120);
    updates.fullName = clean;
    updates.displayName = clean;
  }
  if (patch.age !== undefined) {
    updates.age = patch.age;
  }
  if (patch.country !== undefined) {
    updates.country = patch.country ? patch.country.trim().slice(0, 80) : null;
  }
  if (patch.bio !== undefined) {
    updates.bio = patch.bio ? patch.bio.trim().slice(0, 500) : null;
  }
  if (typeof patch.preferredMarket === 'string') {
    updates.preferredMarket = patch.preferredMarket.slice(0, 20);
  }
  if (typeof patch.preferredCurrency === 'string') {
    updates.preferredCurrency = patch.preferredCurrency.slice(0, 10);
  }

  const [updated] = await db.update(users).set(updates).where(eq(users.id, existing.id)).returning();
  return updated;
}

export async function updateUserPassword(uid: string, currentPassword: string | undefined, newPassword: string) {
  const existing = await getUserByUid(uid);
  if (!existing) throw new Error('User account not found.');
  if (existing.passwordHash) {
    if (!currentPassword || !verifyPassword(currentPassword, existing.passwordHash)) {
      throw new Error('Current password is incorrect.');
    }
  }
  const [updated] = await db
    .update(users)
    .set({
      passwordHash: hashPassword(newPassword),
      authProvider: existing.authProvider === 'google' ? 'both' : existing.authProvider,
    })
    .where(eq(users.id, existing.id))
    .returning();
  return updated;
}

// ---------- Admin Console Directory & Controls ----------
export async function getAdminOverview() {
  const allUsers = await db.select().from(users).orderBy(desc(users.createdAt));
  const holdingsCounts = await db
    .select({ userId: brokerHoldings.userId, cnt: count() })
    .from(brokerHoldings)
    .groupBy(brokerHoldings.userId);
  const credsCounts = await db
    .select({ userId: brokerCredentials.userId, cnt: count() })
    .from(brokerCredentials)
    .groupBy(brokerCredentials.userId);
  const notesCounts = await db
    .select({ userId: researchNotes.userId, cnt: count() })
    .from(researchNotes)
    .groupBy(researchNotes.userId);

  const holdingsMap = new Map(holdingsCounts.map((r) => [r.userId, Number(r.cnt)]));
  const credsMap = new Map(credsCounts.map((r) => [r.userId, Number(r.cnt)]));
  const notesMap = new Map(notesCounts.map((r) => [r.userId, Number(r.cnt)]));

  return {
    users: allUsers.map((u) => ({
      ...serializePublicUser(u),
      holdingsCount: holdingsMap.get(u.id) ?? 0,
      brokerKeysCount: credsMap.get(u.id) ?? 0,
      notesCount: notesMap.get(u.id) ?? 0,
    })),
    totals: {
      totalUsers: allUsers.length,
      activeUsers: allUsers.filter((u) => u.isActive).length,
      totalHoldings: Array.from(holdingsMap.values()).reduce((a, b) => a + b, 0),
      totalBrokerKeys: Array.from(credsMap.values()).reduce((a, b) => a + b, 0),
      totalNotes: Array.from(notesMap.values()).reduce((a, b) => a + b, 0),
    },
  };
}

export async function updateUserActiveByAdmin(userId: number, isActive: boolean) {
  const [target] = await db.select().from(users).where(eq(users.id, userId));
  if (!target) return null;
  if (resolveRoleForEmail(target.email) === 'admin') {
    throw new Error('Cannot disable the primary administrator account.');
  }
  const [updated] = await db
    .update(users)
    .set({ isActive })
    .where(eq(users.id, userId))
    .returning();
  return updated ? serializePublicUser(updated) : null;
}

// ---------- Per-User Encrypted Broker API Credentials ----------
export async function saveBrokerCredential(
  uid: string,
  email: string,
  displayName: string | null | undefined,
  input: {
    broker: BrokerProviderId;
    accountLabel: string;
    secrets: Record<string, string>;
  }
) {
  const user = await getOrCreateUser(uid, email, displayName);
  const primarySecret =
    input.secrets.accessToken || input.secrets.apiKey || input.secrets.clientId || Object.values(input.secrets)[0] || '';
  const maskedPreview = maskSecretValue(primarySecret);
  const encryptedPayload = encryptSecretJson(input.secrets);

  const existing = await db
    .select()
    .from(brokerCredentials)
    .where(and(eq(brokerCredentials.userId, user.id), eq(brokerCredentials.broker, input.broker)));

  if (existing[0]) {
    const [updated] = await db
      .update(brokerCredentials)
      .set({
        accountLabel: input.accountLabel.trim().slice(0, 120) || input.broker.toUpperCase(),
        encryptedPayload,
        maskedPreview,
        status: 'saved',
        lastError: null,
        updatedAt: new Date(),
      })
      .where(and(eq(brokerCredentials.id, existing[0].id), eq(brokerCredentials.userId, user.id)))
      .returning();
    return {
      id: updated.id,
      broker: updated.broker,
      accountLabel: updated.accountLabel,
      maskedPreview: updated.maskedPreview,
      status: updated.status,
      lastSyncAt: updated.lastSyncAt,
      lastError: updated.lastError,
      updatedAt: updated.updatedAt,
    };
  }

  const [created] = await db
    .insert(brokerCredentials)
    .values({
      userId: user.id,
      broker: input.broker,
      accountLabel: input.accountLabel.trim().slice(0, 120) || input.broker.toUpperCase(),
      encryptedPayload,
      maskedPreview,
      status: 'saved',
    })
    .returning();

  return {
    id: created.id,
    broker: created.broker,
    accountLabel: created.accountLabel,
    maskedPreview: created.maskedPreview,
    status: created.status,
    lastSyncAt: created.lastSyncAt,
    lastError: created.lastError,
    updatedAt: created.updatedAt,
  };
}

export async function getUserBrokerCredentialsMasked(uid: string) {
  const user = await getUserByUid(uid);
  if (!user) return [];
  return db
    .select({
      id: brokerCredentials.id,
      broker: brokerCredentials.broker,
      accountLabel: brokerCredentials.accountLabel,
      maskedPreview: brokerCredentials.maskedPreview,
      status: brokerCredentials.status,
      lastSyncAt: brokerCredentials.lastSyncAt,
      lastError: brokerCredentials.lastError,
      updatedAt: brokerCredentials.updatedAt,
    })
    .from(brokerCredentials)
    .where(eq(brokerCredentials.userId, user.id))
    .orderBy(desc(brokerCredentials.updatedAt));
}

export async function getDecryptedBrokerCredential(uid: string, broker: BrokerProviderId) {
  const user = await getUserByUid(uid);
  if (!user) return null;
  const [row] = await db
    .select()
    .from(brokerCredentials)
    .where(and(eq(brokerCredentials.userId, user.id), eq(brokerCredentials.broker, broker)));
  if (!row) return null;
  const secrets = decryptSecretJson(row.encryptedPayload);
  return {
    id: row.id,
    broker: row.broker as BrokerProviderId,
    accountLabel: row.accountLabel,
    secrets,
  };
}

export async function updateBrokerSyncStatus(
  uid: string,
  broker: BrokerProviderId,
  status: 'connected' | 'error',
  errorMessage?: string | null
) {
  const user = await getUserByUid(uid);
  if (!user) return;
  await db
    .update(brokerCredentials)
    .set({
      status,
      lastSyncAt: status === 'connected' ? new Date() : undefined,
      lastError: errorMessage ? errorMessage.slice(0, 400) : null,
      updatedAt: new Date(),
    })
    .where(and(eq(brokerCredentials.userId, user.id), eq(brokerCredentials.broker, broker)));
}

export async function deleteBrokerCredential(uid: string, broker: string): Promise<boolean> {
  const user = await getUserByUid(uid);
  if (!user) return false;
  const deleted = await db
    .delete(brokerCredentials)
    .where(and(eq(brokerCredentials.userId, user.id), eq(brokerCredentials.broker, broker)))
    .returning({ id: brokerCredentials.id });
  return deleted.length > 0;
}

// ---------- Research Notes ----------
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

// ---------- Bookmarks ----------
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

// ---------- Broker Holdings (Zerodha, Upstox, Dhan, Groww, MS Forms, Manual) ----------
export interface BrokerHoldingInput {
  broker: 'zerodha' | 'groww' | 'upstox' | 'dhan' | 'ms_forms' | 'manual';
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
  replaceSameBroker = false,
  brokerToReplace?: BrokerHoldingInput['broker']
) {
  try {
    const user = await getOrCreateUser(uid, email, displayName);
    if (replaceSameBroker && brokerToReplace) {
      await db
        .delete(brokerHoldings)
        .where(and(eq(brokerHoldings.userId, user.id), eq(brokerHoldings.broker, brokerToReplace)));
    }
    if (items.length === 0) return [];

    if (replaceSameBroker && !brokerToReplace) {
      const targetBroker = items[0].broker;
      await db
        .delete(brokerHoldings)
        .where(and(eq(brokerHoldings.userId, user.id), eq(brokerHoldings.broker, targetBroker)));
    }

    const existing = await db.select().from(brokerHoldings).where(eq(brokerHoldings.userId, user.id));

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

// ---------- App Integrations & Outbound Webhooks ----------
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
