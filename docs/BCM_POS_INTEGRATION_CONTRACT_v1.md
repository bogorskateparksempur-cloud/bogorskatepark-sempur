# BCM POS Integration Contract v1

Release target: BCM Management System 0.7.23  
Contract ID: `bcm.pos`  
Contract version: `1`  
Required database schema revision: `26` (revision 26 is additive: it adds the operational sales summary RPC; revision-25 clients keep working)

## 1. Deployment topology

The independently built cashier application must authenticate against the **same Supabase project and BCM database** as the management system if it is expected to read/write the same live inventory, sales, payments, receipts and sessions. Configure only the project's public Supabase URL and publishable/anon key in the cashier application's browser build. Never place a `service_role` key in a browser app, mobile bundle, source repository or downloadable ZIP.

Each app/device signs in independently through the same Supabase Auth project; do not copy auth tokens, localStorage or sessions between apps. RLS scopes each authenticated user. If the cashier application uses a different Supabase project, it is **not automatically cloned or synchronized**. A trusted server-to-server integration/API gateway and an explicit data ownership/synchronization design are required; direct browser-to-browser database sharing is not supported.

## 2. Mandatory handshake

After authentication and before enabling POS actions, call:

```ts
const { data, error } = await supabase.rpc('get_pos_integration_contract', {});
if (error) throw error;
if (data.contract_id !== 'bcm.pos' || data.contract_version !== 1 || data.schema_revision < 26) {
  throw new Error('BCM POS backend/client contract mismatch');
}
if (data.business_rules.brand_share_percent !== 85 || data.business_rules.store_share_percent !== 15) {
  throw new Error('BCM business-rule mismatch');
}
```

The client must also require the `single_active_store_per_organization` capability, advertised read models, columns, enums, RPCs and capabilities listed in the response. If the handshake fails, is missing, or returns an unsupported contract/schema revision, disable POS writes and show an actionable compatibility error. Migration 026 enforces at most one active outlet per organization with a database unique partial index; POS additionally rejects zero or multiple active outlets. Do not silently fall back to direct table writes.

### Minimal client bootstrap

```ts
import { createClient } from '@supabase/supabase-js';
import { getPosIntegrationContract, createPosSaleDraft, recordPosPayment, finalizePosSale } from './posIntegration';

const supabase = createClient(
  import.meta.env.VITE_SUPABASE_URL,
  import.meta.env.VITE_SUPABASE_ANON_KEY,
);

// Sign the cashier in through this app's own login screen first.
const contract = await getPosIntegrationContract(supabase);
// Only enable cashier actions after this call succeeds.
console.info('BCM POS backend ready:', contract.server_release);
```

Copy the shared `src/lib/posIntegration.ts` adapter into the cashier clone (or package it as an internal shared SDK). Do not reimplement its validation/error semantics independently.

## 3. Canonical write API

All writes are performed through authenticated PostgreSQL RPCs. Do not insert/update/delete `sales`, `sale_lines`, `sale_payments`, `sale_payment_reconciliations`, `stock_ledger`, `journal_entries` or `journal_lines` directly from the cashier client.

| Operation | RPC | Important arguments |
|---|---|---|
| Create/replay draft | `create_sale_draft_pos` | `p_outlet_id`, `p_client_transaction_id`, `p_idempotency_key`, `p_lines`, `p_cashier_session_id` |
| Record payment attempt | `record_sale_payment` | `p_sale_id`, `p_tender_type`, `p_amount`, `p_status`, `p_idempotency_key`, provider/evidence fields |
| Finalize paid sale | `finalize_paid_sale` | `p_sale_id` |
| Resolve unknown payment | `reconcile_unknown_sale_payment` | payment ID, resolution, trusted evidence, stable idempotency key |
| Record receipt print | `record_sale_receipt_print` | `p_sale_id`, optional reprint reason |
| Read the day's operational summary | `get_pos_operational_sales_summary` | `p_outlet_id`, optional `p_business_date` (Asia/Jakarta calendar day; default today) |

The exact function argument names and response fields are defined by the installed PostgreSQL function signatures. The handshake publishes the read-model column contract and supported tender/status enums so a cloned app can reject schema drift instead of rendering blank/zero values. Revision 26 also publishes `variant_active_prices` (one row per sellable variant: the price in force right now, already restricted to active variants/products/brands with a valid brand contract — read this instead of paging through the append-only `product_prices` history), `brands` and `brand_contracts`, so every table a cashier terminal reads is a declared, versioned read model. The shared TypeScript adapter is `src/lib/posIntegration.ts`.

## 4. Sale draft payload

Each line must contain:

```ts
{
  variant_id: string;             // BCM product variant UUID
  quantity: number;               // integer 1..100
  discount_amount: number;        // non-negative IDR amount
  discount_approval_id: string | null;
}
```

A request contains 1–50 lines and must not repeat a `variant_id`; combine quantities for the same SKU. Prices, stock availability, brand entitlements and store share are always calculated by the BCM database. Client-calculated totals are display-only and must never be submitted as authoritative financial values.

**The amount to collect is the server's `amount_due`, never the terminal's own total.** A terminal's catalogue can be minutes old when the owner changes a price in BCM Management. `create_sale_draft_pos` returns `amount_due` for a new draft; a *replayed* draft returns only `status`, `sale_id`, `replayed`, `payment_state` and `transaction_number`, so read `sales.amount_due` (and `sale_lines`) for that sale. Before recording any payment compare it with the amount shown to the customer; if they differ, show the server amount and the server lines and let the cashier confirm. Recording the terminal's stale total is not safe: if the price rose, a smaller payment is recorded and `finalize_paid_sale` refuses it ("Verified tender total must equal sale amount exactly"), leaving a sale that cannot be cancelled while a payment is recorded and that blocks closing the shift; if the price fell, the payment is refused ("Tender total would exceed amount due"). The only way out of an underpaid sale is a new payment (new idempotency key) for exactly the remaining amount.

## 5. Idempotency and retry rules

- Generate one cryptographically random idempotency key per user-intended operation and persist it before sending.
- A timeout, lost response, app restart or gateway error is an **ambiguous result**. Retry the exact same request with the exact same key and exact same payload.
- Never generate a replacement key merely because a response timed out.
- Reusing a key with a different sale, cashier session, outlet, SKU, quantity, discount, tender, amount, provider reference, status or evidence is rejected.
- Keep the key until the server response is validated and the client has durably recorded the result.
- If the response cannot be parsed, retain the request as pending and retry the same key; do not mark it as a new transaction.
- A business validation error is a conflict requiring operator review, not an automatic retry loop.

## 6. Payment and finalization semantics

A client success screen is not payment evidence. Cashier clients may record cash according to the server rules. Non-cash payments must remain unresolved until trusted merchant/bank/terminal evidence is reconciled by an authorized role. Do not mark QRIS, transfer, e-wallet, virtual account or EDC paid based only on a customer screenshot or local callback.

`finalize_paid_sale` is the atomic finalization boundary: it verifies the complete paid amount, posts stock deductions and creates the balanced journal in the same database transaction. Do not call `post_paid_sale_journal` again from the client after finalization; the finalization RPC already posts it. A repeated finalize call is safe and returns a replay response.

Brand receives 85% and Store receives 15%. The client must display the allocation returned by the server or read from server-backed sale data; it must not recalculate or override this agreement.

### Operational sales summary (revision 26)

`get_pos_operational_sales_summary(p_outlet_id uuid, p_business_date date default null)` returns the figures for one business day (the Asia/Jakarta calendar day, UTC+7, no DST) computed on the server:

```json
{
  "business_date": "2026-12-10",
  "range_start": "2026-12-09T17:00:00+00:00",
  "range_end": "2026-12-10T17:00:00+00:00",
  "outlet_id": "…",
  "transaction_count": 4,
  "gross_sales": 625000.00,
  "units_sold": 5,
  "verified_tender_total": 625000.00,
  "payment_totals_reconciled": true,
  "payment_breakdown": [{ "tender": "cash", "amount": 540000.00 }, { "tender": "qris", "amount": 85000.00 }],
  "generated_at": "…"
}
```

- Only finalized sales (`status = paid` and `payment_state = paid`) paid inside the business day are counted.
- Verified tender uses the same rule as journal posting (`sale_verified_tender_totals`): verified cash/electronic payments **plus** payments that were recorded as `unknown` and then resolved as `paid` by an owner reconciliation. A cashier cannot read reconciliations, so a terminal must not try to rebuild this figure from `sale_payments` rows: a reconciled QRIS payment keeps the status `unknown` there and would look unpaid.
- Visibility equals the `sales` table policy: owner, admin and supervisor see every sale of the outlet; a cashier sees only their own sales.
- A `payment_totals_reconciled = false` result means verified tender and gross sales really differ in the books; stop and ask BCM Management to investigate.

## 7. Offline contract

Offline mode stores **draft intent only**. It must not accept payment, reserve/decrement inventory, mark a sale paid, issue a final receipt or create journal entries. Each local draft retains its stable transaction ID, idempotency key, outlet, cashier session, timestamp and exact line payload.

When online, sync in creation order through `create_sale_draft_pos`. Delete a local intent only after a valid server sale ID and transaction number have been received. If local deletion fails after server acceptance, keep the same intent/key and replay it safely. If the server reports a business conflict, retain the draft for manual resolution. Do not discard unreadable/corrupt queue records automatically.

IndexedDB is scoped to a browser origin and device. It is not shared between two cloned apps, browsers, devices or domains. The BCM queue provides an operator-visible JSON export/import backup; export preserves raw records and reports validation errors even when a draft is unreadable, but the cashier clone must implement its own durable queue and use this same server idempotency contract. Browser storage can still be cleared by the user/OS; operators should export pending drafts to a secure location when required. Imported drafts are revalidated against the authenticated cashier session and server catalog before becoming sales.

## 8. Read and display rules

- Use authenticated, RLS-filtered reads for catalogue, effective prices, sellable stock, cashier sessions, sale status and receipts.
- Do not infer success from a local cart, queued draft, payment modal, browser cache or optimistic UI.
- Display `pending_payment`, `unknown`, `paid`, conflict and retry states distinctly.
- Only show a final paid receipt after the server confirms the sale is paid and the required payment evidence exists.
- Treat missing fields, unknown enum values, unsupported contract versions and malformed responses as explicit compatibility errors; do not coerce them to zero, empty success or a paid state.

## 9. Required integration acceptance

Before connecting a cloned cashier application to live operations, test against an isolated staging database:

1. Handshake accepts schema revision 26 and rejects older revisions.
2. Same draft key + same payload returns the same `sale_id`.
3. Same draft key + changed lines/discount is rejected.
4. Same payment key + same payload returns the same `payment_id`.
5. Same payment key + changed amount/tender/reference is rejected.
6. Two clients racing for the last unit cannot oversell: stock never goes negative and only one finalization succeeds. Known limitation: drafts do not reserve stock, so the losing sale keeps its recorded payment, cannot be cancelled and blocks closing that cashier's shift until the owner makes stock available again (see `docs/RESIDUAL_RISKS_v0.7.23.md`).
7. Two clients claiming the same provider reference cannot both succeed, including UPDATE attempts.
8. A lost response followed by exact retry produces one sale/payment/journal effect.
9. Offline drafts survive app restart and sync once connectivity returns.
10. Cashier cannot read or operate another cashier's session/sale.
11. A sale cannot be finalized unless verified tenders exactly equal amount due.
12. The final journal balances and retains the 85:15 allocation.

The repository's integration suite (`npm run test:integration`, see `tests/integration/README.md`) automates items 2–8 and 10–12 against a real PostgreSQL database that replays every migration and runs each request as the non-privileged `authenticated` role with a JWT identity, so RLS and grants are exercised the way the Supabase API applies them. It does **not** replace acceptance on your own Supabase project (PostgREST `max_rows`, Realtime, Auth settings, network behaviour) or on the physical cashier devices.
