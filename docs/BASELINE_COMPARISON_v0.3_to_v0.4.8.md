# Baseline comparison — v0.3 to v0.4.8

- v0.4.8 preserves the v0.4.7 source tree and adds migration 014 plus UI, test and operational documentation.
- Migrations 001–013 remain in order; migration 014 is additive.
- Existing inventory, sales, accounting and settlement structures are retained.
- Paid settlement and posted journal history are not rewritten for late provider fees or customer returns; separate adjustment/reversal records are used.
- Multi-user access extends the prior owner-only POS gate through explicit role permissions and session ownership checks.
- Backup and restore scripts are additive and do not automatically run against any configured database.

The archive is a development continuation, not a production-ready replacement. No live database migration or restore drill has been executed in this environment.
