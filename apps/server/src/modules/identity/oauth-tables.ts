import {
  boolean,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  type AnyPgColumn,
} from "drizzle-orm/pg-core";

export function makeOAuthClient(userIdCol: AnyPgColumn) {
  return pgTable(
    "oauth_client",
    {
      id: text("id").primaryKey(),
      clientId: text("client_id").notNull().unique(),
      clientSecret: text("client_secret"),
      clientDiscoveryId: text("client_discovery_id"),
      disabled: boolean("disabled").default(false),
      skipConsent: boolean("skip_consent"),
      enableEndSession: boolean("enable_end_session"),
      subjectType: text("subject_type"),
      scopes: text("scopes").array(),
      clientCredentialsScopes: text("client_credentials_scopes").array().default([]),
      userId: text("user_id").references(() => userIdCol, { onDelete: "cascade" }),
      createdAt: timestamp("created_at", { withTimezone: true }),
      updatedAt: timestamp("updated_at", { withTimezone: true }),
      name: text("name"),
      uri: text("uri"),
      icon: text("icon"),
      contacts: text("contacts").array(),
      tos: text("tos"),
      policy: text("policy"),
      softwareId: text("software_id"),
      softwareVersion: text("software_version"),
      softwareStatement: text("software_statement"),
      redirectUris: text("redirect_uris").array().notNull(),
      postLogoutRedirectUris: text("post_logout_redirect_uris").array(),
      backchannelLogoutUri: text("backchannel_logout_uri"),
      backchannelLogoutSessionRequired: boolean("backchannel_logout_session_required"),
      tokenEndpointAuthMethod: text("token_endpoint_auth_method"),
      applicationType: text("application_type"),
      jwks: text("jwks"),
      jwksUri: text("jwks_uri"),
      grantTypes: text("grant_types").array(),
      responseTypes: text("response_types").array(),
      requirePKCE: boolean("require_pkce"),
      dpopBoundAccessTokens: boolean("dpop_bound_access_tokens").default(false),
      referenceId: text("reference_id"),
      metadata: jsonb("metadata"),
    },
    (table) => [index("oauthClient_userId_idx").on(table.userId)],
  );
}

export const oauthResource = pgTable("oauth_resource", {
  id: text("id").primaryKey(),
  identifier: text("identifier").notNull().unique(),
  name: text("name").notNull(),
  accessTokenTtl: integer("access_token_ttl"),
  refreshTokenTtl: integer("refresh_token_ttl"),
  signingAlgorithm: text("signing_algorithm"),
  signingKeyId: text("signing_key_id"),
  allowedScopes: text("allowed_scopes").array(),
  customClaims: jsonb("custom_claims"),
  dpopBoundAccessTokensRequired: boolean("dpop_bound_access_tokens_required").default(false),
  disabled: boolean("disabled").default(false),
  createdAt: timestamp("created_at", { withTimezone: true }),
  updatedAt: timestamp("updated_at", { withTimezone: true }),
  policyVersion: integer("policy_version").default(1),
  metadata: jsonb("metadata"),
});

export function makeOAuthClientResource(refs: { clientId: AnyPgColumn; resourceId: AnyPgColumn }) {
  return pgTable(
    "oauth_client_resource",
    {
      id: text("id").primaryKey(),
      clientId: text("client_id")
        .notNull()
        .references(() => refs.clientId, { onDelete: "cascade" }),
      resourceId: text("resource_id")
        .notNull()
        .references(() => refs.resourceId, { onDelete: "cascade" }),
      metadata: jsonb("metadata"),
      createdAt: timestamp("created_at", { withTimezone: true }),
    },
    (table) => [
      index("oauthClientResource_clientId_idx").on(table.clientId),
      index("oauthClientResource_resourceId_idx").on(table.resourceId),
    ],
  );
}

export function makeOAuthRefreshToken(refs: {
  clientId: AnyPgColumn;
  sessionId: AnyPgColumn;
  userId: AnyPgColumn;
}) {
  return pgTable(
    "oauth_refresh_token",
    {
      id: text("id").primaryKey(),
      token: text("token").notNull().unique(),
      clientId: text("client_id")
        .notNull()
        .references(() => refs.clientId, { onDelete: "cascade" }),
      sessionId: text("session_id").references(() => refs.sessionId, { onDelete: "set null" }),
      userId: text("user_id")
        .notNull()
        .references(() => refs.userId, { onDelete: "cascade" }),
      referenceId: text("reference_id"),
      authorizationCodeId: text("authorization_code_id"),
      resources: text("resources").array(),
      requestedUserInfoClaims: text("requested_user_info_claims").array(),
      expiresAt: timestamp("expires_at", { withTimezone: true }),
      createdAt: timestamp("created_at", { withTimezone: true }),
      revoked: timestamp("revoked", { withTimezone: true }),
      rotatedAt: timestamp("rotated_at", { withTimezone: true }),
      rotationReplayResponse: text("rotation_replay_response"),
      rotationReplayExpiresAt: timestamp("rotation_replay_expires_at", { withTimezone: true }),
      authTime: timestamp("auth_time", { withTimezone: true }),
      confirmation: jsonb("confirmation"),
      scopes: text("scopes").array().notNull(),
    },
    (table) => [
      index("oauthRefreshToken_clientId_idx").on(table.clientId),
      index("oauthRefreshToken_sessionId_idx").on(table.sessionId),
      index("oauthRefreshToken_userId_idx").on(table.userId),
      index("oauthRefreshToken_authorizationCodeId_idx").on(table.authorizationCodeId),
    ],
  );
}

export function makeOAuthAccessToken(refs: {
  clientId: AnyPgColumn;
  sessionId: AnyPgColumn;
  userId: AnyPgColumn;
  refreshId: AnyPgColumn;
}) {
  return pgTable(
    "oauth_access_token",
    {
      id: text("id").primaryKey(),
      token: text("token").unique(),
      clientId: text("client_id")
        .notNull()
        .references(() => refs.clientId, { onDelete: "cascade" }),
      sessionId: text("session_id").references(() => refs.sessionId, { onDelete: "set null" }),
      userId: text("user_id").references(() => refs.userId, { onDelete: "cascade" }),
      referenceId: text("reference_id"),
      authorizationCodeId: text("authorization_code_id"),
      resources: text("resources").array(),
      requestedUserInfoClaims: text("requested_user_info_claims").array(),
      refreshId: text("refresh_id").references(() => refs.refreshId, { onDelete: "cascade" }),
      expiresAt: timestamp("expires_at", { withTimezone: true }),
      createdAt: timestamp("created_at", { withTimezone: true }),
      revoked: timestamp("revoked", { withTimezone: true }),
      confirmation: jsonb("confirmation"),
      scopes: text("scopes").array().notNull(),
    },
    (table) => [
      index("oauthAccessToken_clientId_idx").on(table.clientId),
      index("oauthAccessToken_sessionId_idx").on(table.sessionId),
      index("oauthAccessToken_userId_idx").on(table.userId),
      index("oauthAccessToken_authorizationCodeId_idx").on(table.authorizationCodeId),
      index("oauthAccessToken_refreshId_idx").on(table.refreshId),
    ],
  );
}

export function makeOAuthConsent(refs: { clientId: AnyPgColumn; userId: AnyPgColumn }) {
  return pgTable(
    "oauth_consent",
    {
      id: text("id").primaryKey(),
      clientId: text("client_id")
        .notNull()
        .references(() => refs.clientId, { onDelete: "cascade" }),
      userId: text("user_id").references(() => refs.userId, { onDelete: "cascade" }),
      referenceId: text("reference_id"),
      resources: text("resources").array(),
      requestedUserInfoClaims: text("requested_user_info_claims").array(),
      scopes: text("scopes").array().notNull(),
      createdAt: timestamp("created_at", { withTimezone: true }),
      updatedAt: timestamp("updated_at", { withTimezone: true }),
    },
    (table) => [
      index("oauthConsent_clientId_idx").on(table.clientId),
      index("oauthConsent_userId_idx").on(table.userId),
    ],
  );
}

export const oauthClientAssertion = pgTable("oauth_client_assertion", {
  id: text("id").primaryKey(),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
});
