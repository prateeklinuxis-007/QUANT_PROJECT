import { relations } from 'drizzle-orm';
import { boolean, doublePrecision, integer, pgTable, real, serial, text, timestamp } from 'drizzle-orm/pg-core';

export const users = pgTable('users', {
  id: serial('id').primaryKey(),
  uid: text('uid').notNull().unique(),
  email: text('email').notNull(),
  displayName: text('display_name'),
  role: text('role').notNull().default('user'), // 'admin' | 'user'
  authProvider: text('auth_provider').notNull().default('google'), // 'google' | 'password' | 'both'
  passwordHash: text('password_hash'),
  fullName: text('full_name'),
  age: integer('age'),
  country: text('country'),
  bio: text('bio'),
  preferredMarket: text('preferred_market').default('ALL'),
  preferredCurrency: text('preferred_currency').default('INR'),
  isActive: boolean('is_active').notNull().default(true),
  lastLoginAt: timestamp('last_login_at'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const researchNotes = pgTable('research_notes', {
  id: serial('id').primaryKey(),
  userId: integer('user_id')
    .references(() => users.id, { onDelete: 'cascade' })
    .notNull(),
  symbol: text('symbol').notNull(),
  title: text('title').notNull(),
  content: text('content').notNull(),
  docId: text('doc_id'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const workspaceBookmarks = pgTable('workspace_bookmarks', {
  id: serial('id').primaryKey(),
  userId: integer('user_id')
    .references(() => users.id, { onDelete: 'cascade' })
    .notNull(),
  itemType: text('item_type').notNull(), // 'doc' | 'task' | 'email'
  externalId: text('external_id').notNull(),
  title: text('title').notNull(),
  symbol: text('symbol'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const brokerHoldings = pgTable('broker_holdings', {
  id: serial('id').primaryKey(),
  userId: integer('user_id')
    .references(() => users.id, { onDelete: 'cascade' })
    .notNull(),
  broker: text('broker').notNull(), // 'zerodha' | 'groww' | 'upstox' | 'dhan' | 'ms_forms' | 'manual'
  symbol: text('symbol').notNull(),
  yahooSymbol: text('yahoo_symbol').notNull(),
  companyName: text('company_name').notNull(),
  exchange: text('exchange').notNull().default('NSE'),
  currency: text('currency').notNull().default('INR'),
  quantity: doublePrecision('quantity').notNull(),
  avgCost: real('avg_cost').notNull(),
  assetClass: text('asset_class').notNull().default('EQUITY'),
  notes: text('notes'),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const brokerCredentials = pgTable('broker_credentials', {
  id: serial('id').primaryKey(),
  userId: integer('user_id')
    .references(() => users.id, { onDelete: 'cascade' })
    .notNull(),
  broker: text('broker').notNull(), // 'zerodha' | 'upstox' | 'dhan' | 'groww' | 'alphavantage' | 'finnhub'
  accountLabel: text('account_label').notNull(),
  encryptedPayload: text('encrypted_payload').notNull(),
  maskedPreview: text('masked_preview').notNull(),
  status: text('status').notNull().default('saved'), // 'saved' | 'connected' | 'error'
  lastSyncAt: timestamp('last_sync_at'),
  lastError: text('last_error'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const appIntegrations = pgTable('app_integrations', {
  id: serial('id').primaryKey(),
  userId: integer('user_id')
    .references(() => users.id, { onDelete: 'cascade' })
    .notNull(),
  appType: text('app_type').notNull(), // 'slack' | 'discord' | 'n8n' | 'msteams' | 'ms_forms' | 'webhook'
  label: text('label').notNull(),
  endpointUrl: text('endpoint_url').notNull(),
  eventScope: text('event_scope').notNull().default('alerts_and_summary'),
  enabled: boolean('enabled').notNull().default(true),
  lastTriggeredAt: timestamp('last_triggered_at'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const usersRelations = relations(users, ({ many }) => ({
  researchNotes: many(researchNotes),
  workspaceBookmarks: many(workspaceBookmarks),
  brokerHoldings: many(brokerHoldings),
  brokerCredentials: many(brokerCredentials),
  appIntegrations: many(appIntegrations),
}));

export const researchNotesRelations = relations(researchNotes, ({ one }) => ({
  author: one(users, {
    fields: [researchNotes.userId],
    references: [users.id],
  }),
}));

export const workspaceBookmarksRelations = relations(workspaceBookmarks, ({ one }) => ({
  owner: one(users, {
    fields: [workspaceBookmarks.userId],
    references: [users.id],
  }),
}));

export const brokerHoldingsRelations = relations(brokerHoldings, ({ one }) => ({
  owner: one(users, {
    fields: [brokerHoldings.userId],
    references: [users.id],
  }),
}));

export const brokerCredentialsRelations = relations(brokerCredentials, ({ one }) => ({
  owner: one(users, {
    fields: [brokerCredentials.userId],
    references: [users.id],
  }),
}));

export const appIntegrationsRelations = relations(appIntegrations, ({ one }) => ({
  owner: one(users, {
    fields: [appIntegrations.userId],
    references: [users.id],
  }),
}));
