// Public surface of the BCM CORE integration kit. The separate BCM POS repository imports this file (path given by
// BCM_CORE_REPO_PATH) so its tests run the real POS code against the real CORE schema, RLS and RPCs.
export {
  CORE_ROOT,
  MIGRATIONS_DIR,
  PostgrestError,
  Session,
  TestDatabase,
  assertDisposableServer,
  createTestDatabase,
  integrationDatabaseUrl,
  requireDatabaseUrl
} from './harness.mjs';
export { callRpc, createPostgrestClient, toPostgrestError } from './postgrest.mjs';
export {
  DEFAULT_BRAND,
  DEFAULT_PRODUCTS,
  createBrand,
  createProduct,
  createUser,
  newAttempt,
  openShift,
  posCalls,
  receiveStock,
  sellForCash,
  seedSellableCatalog,
  seedStore
} from './fixtures.mjs';
export { formatViolations, ledgerViolations } from './invariants.mjs';
