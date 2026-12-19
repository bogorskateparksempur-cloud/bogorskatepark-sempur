#!/usr/bin/env python3
"""Browser smoke test for deployed BCM web app. Requires Python Playwright and Chromium."""
import os, sys
from playwright.sync_api import sync_playwright

base = os.environ.get('BCM_BROWSER_BASE_URL')
if not base:
    raise SystemExit('Set BCM_BROWSER_BASE_URL to the staging web URL.')
errors = []
with sync_playwright() as p:
    launch_options = {"headless": True}
    executable = os.getenv('CHROMIUM_EXECUTABLE_PATH')
    if executable:
        launch_options['executable_path'] = executable
    browser = p.chromium.launch(**launch_options)
    page = browser.new_page(viewport={"width": 1440, "height": 960})
    page.on('pageerror', lambda exc: errors.append(str(exc)))
    response = page.goto(base, wait_until='domcontentloaded', timeout=60000)
    if response is None or response.status >= 400:
        raise SystemExit(f'App navigation failed: {None if response is None else response.status}')
    page.get_by_text('BOGOR COLLECTIVE MARKET', exact=False).first.wait_for(timeout=15000)
    page.get_by_role('heading', name='Selamat datang.').wait_for(timeout=15000)
    if os.getenv('BCM_QA_CASHIER_EMAIL') and os.getenv('BCM_QA_CASHIER_PASSWORD'):
        page.get_by_label('Email akun').fill(os.environ['BCM_QA_CASHIER_EMAIL'])
        page.get_by_label('Kata sandi').fill(os.environ['BCM_QA_CASHIER_PASSWORD'])
        page.get_by_role('button', name='Masuk ke dashboard').click()
        page.get_by_text('Retur & Refund', exact=True).wait_for(timeout=30000)
        page.get_by_text('Retur & Refund', exact=True).click()
        page.wait_for_timeout(1500)
        # Do not submit a sale or payment in this smoke test.
        if page.locator('body').inner_text().strip() == '':
            raise SystemExit('Cashier workspace rendered empty.')
    for width, height in [(390, 844), (768, 1024), (1440, 960)]:
        page.set_viewport_size({"width": width, "height": height})
        page.wait_for_timeout(250)
        overflow = page.evaluate('document.documentElement.scrollWidth > document.documentElement.clientWidth + 2')
        if overflow:
            errors.append(f'Horizontal overflow at viewport {width}x{height}')
    if errors:
        raise SystemExit('Browser errors:\n- ' + '\n- '.join(errors))
    print('BROWSER SMOKE PASS: login shell rendered; responsive overflow checks passed; no uncaught page errors.')
    if not (os.getenv('BCM_QA_CASHIER_EMAIL') and os.getenv('BCM_QA_CASHIER_PASSWORD')):
        print('NOTE: authenticated cashier workspace was not exercised; set disposable cashier QA credentials to run that branch.')
    browser.close()
