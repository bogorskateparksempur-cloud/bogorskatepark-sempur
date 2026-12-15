#!/usr/bin/env python3
"""Run a PostgreSQL client using a URL from the named environment variable without argv URL leakage."""
import os
import sys
from urllib.parse import parse_qs, unquote, urlsplit

if len(sys.argv) < 4 or sys.argv[2] != '--':
    raise SystemExit('Usage: python scripts/pg-run.py ENV_VAR -- command [args...]')
name = sys.argv[1]
raw = os.environ.get(name)
if not raw:
    raise SystemExit(f'Missing required environment variable: {name}')
parsed = urlsplit(raw)
if parsed.scheme not in ('postgres', 'postgresql') or not parsed.hostname or not parsed.path.strip('/'):
    raise SystemExit(f'{name} must be a valid PostgreSQL URL')
query = parse_qs(parsed.query)
env = os.environ.copy()
env.update({
    'PGHOST': parsed.hostname,
    'PGPORT': str(parsed.port or 5432),
    'PGDATABASE': unquote(parsed.path.lstrip('/')),
    'PGUSER': unquote(parsed.username or ''),
    'PGPASSWORD': unquote(parsed.password or ''),
    'PGSSLMODE': query.get('sslmode', ['require'])[0],
})
if 'sslrootcert' in query:
    env['PGSSLROOTCERT'] = query['sslrootcert'][0]
env.pop(name, None)
command = [arg.replace('@PGDATABASE@', env['PGDATABASE']) for arg in sys.argv[3:]]
os.execvpe(command[0], command, env)
