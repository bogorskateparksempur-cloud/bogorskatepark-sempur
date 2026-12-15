#!/usr/bin/env python3
"""Fail when two PostgreSQL URL variables resolve to the same database endpoint."""
import os
import sys
from urllib.parse import unquote, urlsplit

if len(sys.argv) != 3:
    raise SystemExit('Usage: python scripts/assert-distinct-postgres-targets.py SOURCE_ENV TARGET_ENV')


def endpoint(variable: str):
    raw = os.environ.get(variable, '')
    if not raw:
        raise SystemExit(f'Missing required environment variable: {variable}')
    try:
        parsed = urlsplit(raw)
        if parsed.scheme not in ('postgres', 'postgresql') or not parsed.hostname:
            raise ValueError
        database = unquote(parsed.path.lstrip('/'))
        if not database:
            raise ValueError
        port = parsed.port or 5432
    except ValueError:
        raise SystemExit(f'{variable} must be a valid PostgreSQL URL') from None
    return (parsed.hostname.rstrip('.').lower(), port, database)


source_name, target_name = sys.argv[1:]
if endpoint(source_name) == endpoint(target_name):
    raise SystemExit('Refusing operation: source and target resolve to the same PostgreSQL host, port and database.')
