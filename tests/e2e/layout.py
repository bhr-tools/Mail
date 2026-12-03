"""Layout of the search filters, at many widths and in every state.

Run by tests/e2e/run.sh against an instance with several accounts. Checks
what the eye catches and a click-through does not: controls that overlap,
spill out, sit off the line of their neighbours, start at ragged left edges,
or move around when the dates are shown. Screenshots go to $OUT/layout-*.
"""
import os
import sys

from playwright.sync_api import sync_playwright, expect

BASE = os.environ.get("BASE_URL", "http://localhost:18090")
OUT = os.environ.get("OUT", "/tmp")
PASSWORD = "correct horse"
failures = []

# Every visible thing of the filter bar, measured one by one.
CONTROLS = """(root) => [...root.querySelectorAll(
  '.search-chip, .segmented, .search-select, .date-field, .search-person, .search-hint, .filter-icon')]
  .filter((e) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0; })
  .map((e) => { const r = e.getBoundingClientRect();
    return { name: (e.className.baseVal ?? e.className).split(' ')[0] + ':' + (e.textContent || e.placeholder || e.getAttribute('aria-label') || '').trim().slice(0, 14),
             line: e.closest('.filter-line')?.dataset.line ?? '', x: r.x, y: r.y, w: r.width, h: r.height }; })"""


def fail(where, msg):
    failures.append(f"{where}: {msg}")


def overlaps(a, b):
    return a["x"] < b["x"] + b["w"] - 0.5 and b["x"] < a["x"] + a["w"] - 0.5 \
        and a["y"] < b["y"] + b["h"] - 0.5 and b["y"] < a["y"] + a["h"] - 0.5


def visual_rows(items):
    """Controls grouped by the row they sit on (vertical overlap)."""
    rows = []
    for c in sorted(items, key=lambda c: c["y"]):
        for r in rows:
            if c["y"] < r[0]["y"] + r[0]["h"] and r[0]["y"] < c["y"] + c["h"]:
                r.append(c)
                break
        else:
            rows.append([c])
    return rows


PICK = None  # where the fields' column starts, at the current width


def check(page, where, controls_root=".search-filters"):
    # Measured once the page has stopped sliding in.
    page.evaluate("""() => Promise.all(document.getAnimations()
        .filter((a) => a.effect?.getTiming().iterations !== Infinity).map((a) => a.finished.catch(() => {})))""")
    root = page.locator(controls_root)
    box = root.evaluate("e => { const r = e.getBoundingClientRect(), s = getComputedStyle(e);"
                        " return { l: r.x + parseFloat(s.paddingLeft), r: r.right - parseFloat(s.paddingRight) }; }")
    items = root.evaluate(CONTROLS)
    if page.evaluate("document.documentElement.scrollWidth > window.innerWidth"):
        fail(where, "the page scrolls sideways")
    for c in items:
        if c["x"] < box["l"] - 0.5 or c["x"] + c["w"] > box["r"] + 0.5:
            fail(where, f"{c['name']} spills out ({c['x']:.0f}–{c['x'] + c['w']:.0f}, bar {box['l']:.0f}–{box['r']:.0f})")
    # Nested controls (a chip in a segmented) are not compared.
    flat = [c for c in items]
    for i, a in enumerate(flat):
        for b in flat[i + 1:]:
            if overlaps(a, b):
                fail(where, f"{a['name']} overlaps {b['name']}")
    # The fields' column stays put, whatever is switched on.
    global PICK
    if controls_root == ".search-filters":
        x = round(page.locator(".filter-pick").first.evaluate("e => e.getBoundingClientRect().x"))
        if where.endswith("idle"):
            PICK = x
        elif x != PICK:
            fail(where, f"the fields' column moved ({PICK} → {x})")
    rows = visual_rows(items)
    for r in rows:
        mids = [c["y"] + c["h"] / 2 for c in r]
        if max(mids) - min(mids) > 1:
            fail(where, "off the line: " + ", ".join(f"{c['name']}@{c['y'] + c['h'] / 2:.1f}" for c in r))
        heights = {round(c["h"]) for c in r if not c["name"].startswith(("search-hint", "filter-icon"))}
        if len(heights) > 1:
            fail(where, f"mixed heights {sorted(heights)} on one row: " + ", ".join(c["name"] for c in r))
    return items, rows


def desktop(browser, width, session):
    ctx = browser.new_context(viewport={"width": width, "height": 800}, storage_state=session)
    page = ctx.new_page()
    page.on("pageerror", lambda e: fail(f"{width}px", f"page error: {e}"))
    page.goto(BASE)
    page.wait_for_selector("#thread-list .thread-row")
    page.keyboard.press("/")
    filters = page.locator(".search-filters")
    expect(filters).to_be_visible()
    w = f"{width}px"

    items, rows = check(page, f"{w} idle")
    # The lines of the bar are always the same ones, in the same order; each
    # starts at the same left edge (after its icon).
    lines = filters.locator(".filter-line")
    if lines.count() != 3:
        fail(w, f"{lines.count()} filter lines, 3 expected")
    for part in (".filter-toggles", ".filter-pick"):
        lefts = {round(v) for v in filters.locator(part).evaluate_all("ls => ls.map((l) => l.getBoundingClientRect().x)")}
        if len(lefts) > 1:
            fail(w, f"{part} start at different x: {sorted(lefts)}")
    if len(rows) != 3:
        fail(w, f"{len(rows)} rows, 3 expected (a line wrapped, or two shared a row)")
    page.screenshot(path=f"{OUT}/layout-{width}-idle.png")

    # Dates shown: they come in on their line, the rest does not move.
    filters.get_by_role("button", name="Dates").click()
    expect(page.locator(".date-popover")).to_be_visible()
    page.keyboard.press("Escape")
    expect(page.locator(".date-popover")).to_have_count(0)
    expect(filters.locator(".search-dates")).to_be_visible()
    shown, _ = check(page, f"{w} dates")
    before = {(c["name"], c["line"]): (round(c["x"]), round(c["y"])) for c in items}
    for c in shown:
        key = (c["name"], c["line"])
        if key in before and c["line"] != "when" and before[key] != (round(c["x"]), round(c["y"])):
            fail(f"{w} dates", f"{c['name']} moved when the dates were shown")
    page.screenshot(path=f"{OUT}/layout-{width}-dates.png")

    # Everything set: one account, a folder, the three states, two days, people.
    filters.locator(".search-chip", has_text="INP").click()
    filters.locator(".search-select").select_option("archive")
    for s in ("Unread", "Starred", "Attachment"):
        filters.locator(".search-chip", has_text=s).click()
    first = filters.get_by_label("Day, or first day")
    first.fill("2025-03-01"); first.press("Enter")
    last = filters.get_by_label("Last day (optional)")
    last.fill("2025-03-09"); last.press("Enter")
    filters.get_by_label("Sender").fill("camille.martin@example.org")
    filters.get_by_label("Recipient").fill("someone")
    check(page, f"{w} all set")
    page.screenshot(path=f"{OUT}/layout-{width}-all.png")
    ctx.close()


def sign_in(browser):
    """Sets the password once; every other page reuses the session."""
    ctx = browser.new_context()
    page = ctx.new_page()
    page.goto(BASE)
    page.get_by_placeholder("At least 4 characters").fill(PASSWORD)
    page.get_by_placeholder("Repeat the password").fill(PASSWORD)
    page.get_by_role("button", name="Set password and continue").click()
    page.wait_for_selector("#thread-list .thread-row")
    session = ctx.storage_state()
    ctx.close()
    return session


def phone(browser, width, session):
    ctx = browser.new_context(viewport={"width": width, "height": 800}, is_mobile=True, has_touch=True,
                              storage_state=session)
    page = ctx.new_page()
    page.goto(BASE)
    page.wait_for_selector("#thread-list .thread-row")
    page.locator(".tab[data-tab=search]").tap()
    page.locator(".filters-button").tap()
    body = ".filters-page .modal-body"
    expect(page.locator(body)).to_be_visible()
    check(page, f"phone {width}px", body)
    page.locator(".filters-page .segmented button", has_text="Dates").tap()
    expect(page.locator(".date-popover")).to_be_visible()
    page.keyboard.press("Escape")
    expect(page.locator(".date-popover")).to_have_count(0)
    check(page, f"phone {width}px dates", body)
    page.screenshot(path=f"{OUT}/layout-phone-{width}.png", full_page=True)
    ctx.close()


with sync_playwright() as p:
    browser = p.chromium.launch()
    try:
        session = sign_in(browser)
        for width in (769, 820, 900, 1024, 1280, 1600, 1920):
            desktop(browser, width, session)
        for width in (360, 390):
            phone(browser, width, session)
    finally:
        browser.close()

if failures:
    print("\n".join(failures))
    sys.exit(1)
print("layout ok")
