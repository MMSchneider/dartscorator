# Dart Scorator - Your darts night, on the big screen.
# Copyright (C) 2026 Mike Schneider
#
# This program is free software: you can redistribute it and/or modify
# it under the terms of the GNU General Public License as published by
# the Free Software Foundation, either version 3 of the License, or
# (at your option) any later version.
#
# This program is distributed in the hope that it will be useful,
# but WITHOUT ANY WARRANTY; without even the implied warranty of
# MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the
# GNU General Public License for more details.
#
# You should have received a copy of the GNU General Public License
# along with this program.  If not, see <https://www.gnu.org/licenses/>.

"""Test dual-view framing, per-board browser storage and the read-only overlay without cameras."""

import os
from pathlib import Path
from urllib.parse import parse_qs, urlsplit

from playwright.sync_api import expect, sync_playwright


ROOT = Path(__file__).resolve().parents[2]


def serve(route):
    """Serve display assets, accept layout saves and supply one snapshot per channel."""
    url = urlsplit(route.request.url)
    params = parse_qs(url.query)
    if url.path.startswith("/api/dual-camera/layout/"):
        if route.request.method == "POST":
            assert route.request.headers["x-dartscorator-camera"] == "1"
            assert set(route.request.post_data_json["frames"]) == {"board", "player"}
        route.fulfill(content_type="application/json", body="null")
        return
    assert route.request.method == "GET"
    if url.path == "/api/live-state":
        assert params["since"] == ["-1"]
        live = params.get("channel") in (["t1-b2"], ["t1-b3"])
        cricket = params.get("channel") == ["t1-b3"]
        route.fulfill(json={
            "version": 1, "active": live, "game": {"type": "Cricket" if cricket else "501", "checkout": "Double", "leg": 2},
            "players": [{"name": "A <B>", "score": 40, "active": True, "finish": "D20", "throws": [{"text": 0}, {"text": "T20"}],
                         "game_average": 61.53, "leg_average": 78.26, "checkout_opportunities": 4, "checkout_quote": 25}],
        })
    elif url.path == "/php/ui_preferences.php":
        route.fulfill(content_type="text/javascript", body="")
    elif url.path.startswith(("/js/", "/css/", "/images/")) or url.path in ("/dual-camera.html", "/display.html"):
        route.fulfill(path=ROOT / url.path.lstrip("/"))
    else:
        route.fulfill(status=404)


def check(browser):
    """Exercise zoom, drag, keyboard pan, reset, reload and an already-open audience window."""
    with browser.new_context(base_url="http://app.test") as context:
        # Simulate the long poll waiting in the browser so navigation cancels it cleanly.
        context.add_init_script("""{
          const fetchOnce = window.fetch;
          window.fetch = (url, opts) => new URL(url, location.href).searchParams.get("since") === "1"
            ? new Promise(resolve => { window.nextState = resolve; }) : fetchOnce(url, opts);
        }""")
        context.route("**/*", serve)
        page = context.new_page()
        page.goto("/dual-camera.html?setup=1&t=1&board=2")
        expect(page.locator("#signal")).to_have_text("Live")
        expect(page.locator("#route .suggested")).to_have_text("D20")
        expect(page.locator("#visit span")).to_have_text(["0", "T20", "–"])
        expect(page.locator("#route .suggested")).to_have_css("background-color", "rgb(255, 210, 74)")
        expect(page.locator("#rows")).to_contain_text("A <B>")
        expect(page.locator(".labels span")).to_have_text(["Player", "Game Avg", "Leg Avg", "CO%", "Sets", "Legs", "Left"])
        expect(page.locator("#rows span")).to_have_text(["▶ A <B>", "61.5", "78.3", "25%", "0", "0", "40"])
        # The next leg starts with the game average intact and no darts thrown.
        page.wait_for_function("typeof window.nextState === 'function'")
        page.evaluate("""() => window.nextState(Response.json({
          version: 1, active: true, game: { type: "501", checkout: "Double", leg: 3 },
          players: [{ name: "A <B>", active: true, score: 501, game_average: 61.53, leg_average: 0 }]
        }))""")
        expect(page.locator("#rows span")).to_have_text(["▶ A <B>", "61.5", "0.0", "—", "0", "0", "501"])
        page.locator("#board-zoom").fill("170")
        page.locator("#player-zoom").fill("140")
        page.locator("#player").press("ArrowRight")
        box = page.locator("#board").bounding_box()
        page.mouse.move(box["x"] + 100, box["y"] + 100)
        page.mouse.down()
        page.mouse.move(box["x"] + 130, box["y"] + 130)
        page.mouse.up()
        assert int(page.locator("#board-x").input_value()) > 0
        page.reload()
        expect(page.locator("#board-zoom")).to_have_value("170")
        expect(page.locator("#player-x")).to_have_value("2")
        with context.expect_page() as opened:
            page.locator("#open").click()
        view = opened.value
        expect(view.locator("#signal")).to_have_text("Live")
        expect(view.locator("#setup")).to_be_hidden()
        page.locator(".framing button").first.click()
        view.wait_for_function("document.querySelector('canvas').width === 1600 && "
                               "document.querySelector('canvas').clientWidth === document.querySelector('#board').clientWidth")
        expect(page.locator("#player-zoom")).to_have_value("140")
        page.goto("/dual-camera.html?t=1&board=3")
        expect(page.locator("#signal")).to_have_text("Live")
        expect(page.locator("#format")).to_have_text("Cricket")
        expect(page.locator(".labels span").last).to_have_text("Score")
        expect(page.locator(".labels span:visible")).to_have_text(["Player", "Sets", "Legs", "Score"])
        page.goto("/dual-camera.html?setup=1")
        expect(page.locator("#player-zoom")).to_have_value("100")
        expect(page.locator("#format")).to_have_text("Sample scores")
        page.locator("#split").check()
        expect(page.locator("#left-scores .line:not(.labels)")).to_have_count(3)
        expect(page.locator("#rows .line")).to_have_count(3)
        expect(page.locator("#left-scores .suggested")).to_have_text(["T20", "Bull"])
        expect(page.locator("#left-scores .thrown")).to_have_text("T20")
        expect(page.locator("#scores .footer")).to_be_hidden()
        check_panel_drag(page)
        page.goto("/dual-camera.html")
        expect(page.locator("#format")).to_have_text("Waiting for a game")
        expect(page.locator("#rows")).to_be_empty()
        expect(page.locator(".labels")).to_be_hidden()
        page.set_viewport_size({"width": 390, "height": 844})
        assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")


def check_panel_drag(page):
    """Resize independently, cross the camera boundary, clamp at the edge and reset only overlays."""
    screen = page.locator("#screen").bounding_box()
    left = page.locator("#left-scores")
    right = page.locator("#scores")
    original = left.bounding_box()
    page.locator("#left-scores-scale").fill("75")
    page.locator("#scores-scale").fill("125")
    assert abs(left.bounding_box()["width"] / original["width"] - .75) < .01
    assert abs(right.bounding_box()["width"] / original["width"] - 1.25) < .01
    box = left.bounding_box()
    page.mouse.move(box["x"] + 10, box["y"] + 10)
    page.mouse.down()
    page.mouse.move(screen["x"] + screen["width"] + 20, screen["y"] - 5, steps=5)
    page.mouse.up()
    moved = left.bounding_box()
    assert abs(moved["y"] - screen["y"]) < 1
    assert abs(moved["x"] + moved["width"] - screen["x"] - screen["width"]) < 1
    page.locator("#reset-overlays").click()
    expect(page.locator("#scores-scale")).to_have_value("100")
    expect(page.locator("#left-scores-scale")).to_have_value("100")
    assert left.bounding_box() == original
    expect(page.locator("#split")).to_be_checked()


def check_shared_display(browser):
    """Load a five-seat server layout in a clean browser and check ordered keyboard presses."""
    with browser.new_context(base_url="http://app.test") as context:
        context.route("**/*", serve)
        context.add_init_script("""{
          const fetchReal = window.fetch;
          window.sent = [];
          window.fetch = (url, opts) => {
            const path = new URL(url, location.href);
            if (path.pathname === "/api/dual-camera/layout/main") {
              const pane = {zoom:145,x:0,y:0};
              return Promise.resolve(Response.json({
                frames:{board:pane,player:pane},sources:{board:"",player:""},split:true
              }));
            }
            if (path.pathname === "/api/live-state") {
              const turn = (index, version) => Response.json({
                version,active:true,game_id:"test",game:{type:"501",checkout:"Double",leg:1},
                players:Array.from({length:5}, (_,i) => ({name:"Seat "+(i+1),score:40,active:i===index,
                  throws:[{text:"T20"}],finish:"D20"}))
              });
              if (path.searchParams.get("since") === "-1") return Promise.resolve(turn(3,1));
              return new Promise(resolve => { window.changeTurn = (i,v) => resolve(turn(i,v)); });
            }
            if (path.pathname === "/php/remote_keys.php") {
              window.sent.push(opts.body.get("key"));
              return Promise.resolve(Response.json({}));
            }
            return fetchReal(url,opts);
          };
        }""")
        page = context.new_page()
        page.goto("/dual-camera.html")
        expect(page.locator("#left-scores .line:not(.labels)")).to_have_count(3)
        expect(page.locator("#rows .line")).to_have_count(2)
        expect(page.locator("#rows .active")).to_contain_text("Seat 4")
        # Cross the 3+2 boundary in both directions without reloading the display.
        for version, seat, side in [(2, 2, "left-scores"), (3, 3, "scores")]:
            page.evaluate("([i,v]) => window.changeTurn(i,v)", [seat, version])
            expect(page.locator(f"#{side} .active")).to_contain_text(f"Seat {seat+1}")
            expect(page.locator(f"#{side} .thrown")).to_be_visible()
            expect(page.locator(".thrown:visible")).to_have_count(1)
            expect(page.locator(".suggested:visible")).to_have_count(1)
        page.keyboard.type("T25")
        page.keyboard.press("Enter")
        expect(page.locator(".throw-input")).to_have_text("Invalid dart")
        page.keyboard.type("T20")
        page.keyboard.press("Enter")
        page.keyboard.type("50")
        page.keyboard.press("Enter")
        page.wait_for_function("window.sent.length >= 4")
        assert page.evaluate("window.sent") == ["O", "J", "N", "K"]


def check_camera_decisions(browser):
    """Keep the live scorer authoritative for bull choices, win acknowledgements and undo."""
    with browser.new_context(base_url="http://app.test") as context:
        context.route("**/*", serve)
        context.add_init_script("""{
          const fetchReal = window.fetch;
          window.presses = [];
          window.fetch = (url, opts) => {
            const path = new URL(url, location.href);
            if (path.pathname === "/api/live-state") return new Promise(() => {});
            if (path.pathname === "/php/remote_keys.php") {
              window.presses.push(opts.body.get("key"));
              return Promise.resolve(Response.json({}));
            }
            return fetchReal(url,opts);
          };
        }""")
        page = context.new_page()
        page.goto("/dual-camera.html")
        page.evaluate("""() => {
          window.publish = fields => {
            window.DartScoratorLiveState = () => ({active:true,game_id:"test", ...fields});
            window.dispatchEvent(new CustomEvent("dart-state"));
          };
          window.bull = picked => publish({bull_off:{players:["A","B","C"],picked}});
          window.win = (type,choice) => publish({finished:type==="game",result:{choice,
            type,winner:"A <B>",rows:[{name:"A",legs:"<b>1</b>"}],score:[],highlights:[]
          }});
          bull([]);
        }""")
        page.keyboard.press("2")
        page.wait_for_function("presses.length === 1")
        page.evaluate("bull([1])")
        expect(page.locator('[data-n="2"]')).to_be_disabled()
        page.locator("#bullOffUndo").click()
        page.wait_for_function("presses.length === 2")
        page.evaluate("win('leg')")
        expect(page.locator("#bullOffPanel")).to_be_hidden()
        expect(page.locator(".rv-winner")).to_have_text("A <B>")
        expect(page.locator(".rv-table td b")).to_have_count(0)
        page.keyboard.press("u")
        page.wait_for_function("presses.length === 3")
        page.evaluate("win('set')")
        page.locator("#rv-ok").click()
        page.wait_for_function("presses.length === 4")
        page.evaluate("win('game')")
        expect(page.locator("#rv-undo")).to_be_enabled()
        expect(page.locator("#rv-ok")).to_be_disabled()
        page.keyboard.press("1")
        page.wait_for_function("presses.length === 5")
        page.evaluate("win('game','1')")
        page.keyboard.press("Enter")
        page.keyboard.press("Enter")
        page.wait_for_function("presses.length === 6")
        page.evaluate("bull([])")
        expect(page.locator("#resultView")).to_be_hidden()
        assert page.evaluate("presses") == ["2", "Q", "Q", "R", "1", "R"]


def check_camera_rotation(browser):
    """An immediate snapshot with no subsequent throws must start and sustain the rotation."""
    with browser.new_context(base_url="http://app.test") as context:
        context.route("**/*", serve)
        context.add_init_script("""{
          const fetchReal = window.fetch;
          window.fetch = (url, opts) => {
            const path = new URL(url, location.href);
            if (path.pathname === "/api/display-slides") {
              return Promise.resolve(Response.json({game:{
                mode:"camera",order:["dual","live"],
                slides:{dual:{on:true,seconds:3},live:{on:true,seconds:3}}
              }}));
            }
            if (path.pathname === "/api/live-state") {
              if (path.searchParams.get("since") !== "-1") return new Promise(() => {});
              window.firstStateReady = document.readyState;
              return Promise.resolve(Response.json({
                version:1,active:true,game_id:"test",game:{type:"501",checkout:"Double",leg:1},
                players:[{name:"Player",score:501,active:true,throws:[]}],events:[]
              }));
            }
            return fetchReal(url,opts);
          };
        }""")
        page = context.new_page()
        page.goto("/display.html")
        frame = page.locator("#tv-dual")
        expect(frame).to_be_visible()
        assert page.evaluate("window.firstStateReady") != "loading"
        expect(frame).to_have_count(0)
        expect(frame).to_be_visible()


def check_recovery(browser):
    """Simulate a poisoned decoder followed by a stalled decode and verify recovery in place."""
    with browser.new_context(base_url="http://app.test") as context:
        context.route("**/*", serve)
        context.add_init_script("""{
          const id = "a".repeat(20);
          localStorage.setItem("dartscorator.sources.v1.main", JSON.stringify({board:id}));
          const fetchReal = window.fetch;
          let frames = 0;
          window.fetch = (url, opts) => {
            const path = new URL(url, location.href);
            if (path.pathname === "/api/dual-camera") {
              return Promise.resolve(Response.json({enabled:true, cameras:[{id,label:"Board"}]}));
            }
            if (path.pathname.endsWith("/frame")) {
              const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="32" height="24"/>';
              return Promise.resolve(new Response(svg, {headers:{
                "Content-Type":"image/svg+xml", "X-Camera-Frame":String(++frames)
              }}));
            }
            return path.searchParams.get("since") === "1" ? new Promise(() => {}) : fetchReal(url,opts);
          };
          const decode = HTMLImageElement.prototype.decode;
          HTMLImageElement.prototype.decode = function () {
            if (frames === 2 || this.failed) {
              this.failed = true;
              return Promise.reject(new Error("Invalid image request"));
            }
            if (frames === 3) return new Promise(() => {});
            this.dataset.frame = frames;
            return decode.call(this);
          };
        }""")
        page = context.new_page()
        page.goto("/dual-camera.html")
        page.wait_for_function("Number(document.querySelector('#board .feed')?.dataset.frame) >= 5", timeout=10000)
        expect(page.locator("#board .feed")).to_be_visible()
        expect(page.locator("#board .feed-status")).to_be_hidden()
        expect(page.locator("#format")).to_have_text("Waiting for a game")


if __name__ == "__main__":
    with sync_playwright() as playwright:
        browser = playwright.chromium.launch(channel=os.getenv("PLAYWRIGHT_CHANNEL"))
        check(browser)
        check_shared_display(browser)
        check_camera_decisions(browser)
        check_camera_rotation(browser)
        check_recovery(browser)
        browser.close()
