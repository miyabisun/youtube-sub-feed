//! The page of the real server in a real browser, for what only a browser's engine shows:
//! where things lie and how big they are, what is over what, the colours the theme resolves
//! to, the focus the keys move, and real touch input with the scrolling it does. The rest of
//! the page is tested in happy-dom (client/src/pages/*.test.ts).
//!
//! One browser for the whole run, with tests running in parallel (up to four concurrent
//! `BrowserContext`s inside that single browser). Each test gets an isolated page and a server
//! of its own: this crate's router on a port the OS chooses, over a database in a temporary
//! directory that holds one channel, its videos and two groups. The server is started without
//! its sync workers, and each page fails every request to `YouTube` and Google: nothing leaves
//! the machine. Set `CHROME_CDP_URL=ws://...` to reuse an already running
//! `chrome-headless-shell`. It serves the built page: build it first
//! (`cd client && npm run build`). `cargo test --test page -- <words>` runs the tests whose
//! titles hold any of the words; `--skip <words>` leaves those out.
#![allow(clippy::unwrap_used)] // helpers outside #[test] fns
use serde_json::{json, Value};
use std::{
    fmt::Write,
    future::Future,
    pin::Pin,
    sync::{Arc, Mutex},
    time::{Duration, Instant},
};
use tokio::sync::Semaphore;
use youtube_sub_feed::{
    config::Config,
    state::{Api, AppState, WarningCooldown},
    websub::hub::Hub,
};

use browser::{Browser, Page};

#[path = "support/browser.rs"]
mod browser;
#[path = "support/cdp.rs"]
mod cdp;

/// Maximum number of concurrent `BrowserContext`s sharing the single browser process.
const CONCURRENCY: usize = 4;

type Run = Pin<Box<dyn Future<Output = ()> + Send>>;
/// A test: its title, and what it does on the page and the server it is given.
type Test = (&'static str, fn(Arc<Page>, Arc<Server>) -> Run);

macro_rules! test {
    ($title:literal, $test:ident) => {
        ($title, |page, server| Box::pin($test(page, server)))
    };
}

/// The channel the server holds.
const CHANNEL: &str = "UCxxxxxxxxxxxxxxxxxxxxxx";
/// Its videos in the feed, newest first: the third a Short, the fourth live, the fifth the
/// archive of a stream.
const IDS: [&str; 8] = [
    "aaaaaaaaaa1",
    "bbbbbbbbbb2",
    "cccccccccc3",
    "dddddddddd4",
    "eeeeeeeeee5",
    "ffffffffff6",
    "gggggggggg7",
    "hhhhhhhhhh8",
];
/// What the browser must not reach: the thumbnails and everything else of `YouTube` and Google.
const ELSEWHERE: [&str; 6] = [
    "*ytimg.com*",
    "*ggpht.com*",
    "*youtube.com*",
    "*google.com*",
    "*googleapis.com*",
    "*gstatic.com*",
];

/// The server of one test.
struct Server {
    base: String,
    state: AppState,
    _dir: tempfile::TempDir,
}

impl Server {
    async fn start() -> Self {
        assert!(
            std::path::Path::new("client/build/index.html").exists(),
            "client/build/index.html not found. Run: cd client && npm run build"
        );
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("feed.db");
        let conn = youtube_sub_feed::db::open(path.to_str().unwrap());
        conn.execute_batch(&seed()).unwrap();
        let state = AppState {
            db: Arc::new(Mutex::new(conn)),
            config: Config {
                port: 0,
                db_path: path.display().to_string(),
                public_base_url: None,
                gis_client_id: String::new(),
                discord_webhook_url: None,
                websub_callback_url: "http://127.0.0.1:1/api/websub/callback".into(),
                youtube_api_key: None,
                youtube_api_daily_budget: None,
                catchup_interval_minutes: None,
                is_production: false,
            },
            // whatever the server would ask of another host goes nowhere
            http: reqwest::Client::builder()
                .proxy(reqwest::Proxy::all("http://127.0.0.1:1").unwrap())
                .build()
                .unwrap(),
            hub: Arc::new(Hub::default()),
            youtube_api: Arc::new(Api::default()),
            youtube_browse_url: "http://127.0.0.1:1/browse".into(),
            enrichment_lock: Arc::new(tokio::sync::Mutex::new(())),
            catchup_lock: Arc::new(tokio::sync::Mutex::new(())),
            warning_cooldown: Arc::new(WarningCooldown::default()),
        };
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let base = format!("http://{}", listener.local_addr().unwrap());
        let app = youtube_sub_feed::routes::build_router(state.clone());
        tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
        Self {
            base,
            state,
            _dir: dir,
        }
    }

    fn url(&self, path: &str) -> String {
        format!("{}{path}", self.base)
    }

    /// Changes what the server holds.
    fn sql(&self, sql: &str) {
        self.state.conn().execute_batch(sql).unwrap();
    }

    /// One number the server holds.
    fn number(&self, sql: &str) -> i64 {
        self.state
            .conn()
            .query_row(sql, [], |row| row.get(0))
            .unwrap()
    }
}

/// What the database begins with: the user, the channel with its videos and two groups it
/// is in, and two videos already watched (the history).
fn seed() -> String {
    let now = chrono::Utc::now().timestamp();
    let mut sql = format!(
        "INSERT INTO users (id, email, role) VALUES (1, 'me@example.test', 'master');
         INSERT INTO channels (id, title) VALUES ('{CHANNEL}', 'とても長いチャンネルの名前 とても長いチャンネルの名前');
         INSERT INTO user_channels (user_id, channel_id, show_livestreams) VALUES (1, '{CHANNEL}', 1);
         INSERT INTO groups (id, user_id, name, sort_order) VALUES (1, 1, 'ブルアカ', 0), (2, 1, '情報', 1);
         INSERT INTO channel_groups (channel_id, group_id) VALUES ('{CHANNEL}', 1), ('{CHANNEL}', 2);
         INSERT INTO videos (id, channel_id, title, published_at) VALUES
           ('wwwwwwwwww1', '{CHANNEL}', '見た動画 1', {old}), ('wwwwwwwwww2', '{CHANNEL}', '見た動画 2', {old});
         INSERT INTO user_videos (user_id, video_id, is_hidden) VALUES (1, 'wwwwwwwwww1', 1), (1, 'wwwwwwwwww2', 1);",
        old = now - 86_400,
    );
    for (i, id) in IDS.iter().enumerate() {
        let title = if i == 0 {
            "長い長いタイトルの動画 ".repeat(8)
        } else {
            format!("動画 {i}")
        };
        let ended = if i == 4 {
            (now - 600).to_string()
        } else {
            "NULL".into()
        };
        writeln!(
            sql,
            "INSERT INTO videos (id, channel_id, title, published_at, duration, is_short, is_livestream, livestream_ended_at)
             VALUES ('{id}', '{CHANNEL}', '{title}', {at}, 'PT10M', {short}, {live}, {ended});",
            at = now - 3_600 - 60 * i64::try_from(i).unwrap(),
            short = i32::from(i == 2),
            live = i32::from(i == 3 || i == 4),
        )
        .unwrap();
    }
    sql
}

/// Waits until `selector` matches something on the page.
async fn shown(page: &Page, selector: &str) {
    page.until(
        &format!("{selector} is on the page"),
        "return document.querySelector(arguments[0]) !== null",
        json!(selector),
    )
    .await;
}

/// Clicks the middle of what `selector` matches first, with the mouse.
async fn click(page: &Page, selector: &str) {
    shown(page, selector).await;
    let at = page
        .js(
            "const box = document.querySelector(arguments[0]).getBoundingClientRect(); \
             return [box.left + box.width / 2, box.top + box.height / 2];",
            json!(selector),
        )
        .await;
    page.click(at[0].as_f64().unwrap(), at[1].as_f64().unwrap())
        .await;
}

/// Whether the page is no wider than the window: it does not scroll sideways.
async fn no_sideways_scroll(page: &Page) -> bool {
    page.js(
        "return document.documentElement.scrollWidth <= window.innerWidth",
        Value::Null,
    )
    .await
        == json!(true)
}

/// What is drawn around the focused element: the outline, and whether its border takes the
/// accent colour.
const FOCUSED: &str = "const el = document.activeElement; \
    const style = getComputedStyle(el); \
    const probe = document.body.appendChild(document.createElement('i')); \
    probe.style.color = 'var(--c-accent)'; \
    const accent = getComputedStyle(probe).color; \
    probe.remove(); \
    return { \
      el: el.tagName.toLowerCase() + (el.tagName === 'INPUT' ? `[${el.type}]` : ''), \
      ring: style.outlineStyle === 'none' ? 0 : parseFloat(style.outlineWidth), \
      accentBorder: style.borderTopColor === accent && parseFloat(style.borderTopWidth) > 0, \
    };";

/// The switch of a channel named `name`, as a selector the page scripts are given.
const SWITCH: &str = "[...document.querySelectorAll('[role=switch]')].find((el) => el.innerText.trim() === arguments[0])";

async fn open_channel(page: &Page, server: &Server) {
    page.open(&server.url(&format!("/channel/{CHANNEL}"))).await;
    page.until(
        "the four switches",
        "return document.querySelectorAll('[role=switch]').length === 4",
        Value::Null,
    )
    .await;
}

// ---- the switches of a channel ----

async fn switch_by_keyboard(page: Arc<Page>, server: Arc<Server>) {
    page.look("dark", 1280, 800).await;
    open_channel(&page, &server).await;
    page.js(&format!("{SWITCH}.focus()"), json!("ショートNG"))
        .await;
    page.key("Tab").await;
    page.until(
        "投稿NG has the focus after a Tab",
        "return document.activeElement.innerText.trim() === '投稿NG'",
        Value::Null,
    )
    .await;
    let focused = page.js(FOCUSED, Value::Null).await;
    assert!(
        focused["ring"].as_f64().unwrap() > 0.0,
        "the focused switch shows the ring: {focused}"
    );
    page.key("Space").await;
    page.until(
        "Space turns 投稿NG on",
        "return document.activeElement.getAttribute('aria-checked') === 'true'",
        Value::Null,
    )
    .await;
    let deadline = Instant::now() + Duration::from_secs(5);
    while server.number("SELECT hide_posts FROM user_channels") != 1 {
        assert!(Instant::now() < deadline, "the key press saved 投稿NG");
        tokio::time::sleep(Duration::from_millis(10)).await;
    }
}

async fn switches_fit(page: Arc<Page>, server: Arc<Server>) {
    server.sql("UPDATE user_channels SET hide_posts = 1");
    for (width, scheme) in [(320, "dark"), (400, "dark"), (400, "light"), (1280, "dark")] {
        page.look(scheme, width, 800).await;
        open_channel(&page, &server).await;
        let at = format!("{width}px {scheme}");
        assert!(
            no_sideways_scroll(&page).await,
            "{at}: the page does not scroll sideways"
        );
        let boxes = page
            .js(
                "return [...document.querySelectorAll('[role=switch]')].map((el) => { \
                   const r = el.getBoundingClientRect(); \
                   const track = el.querySelector('.toggle-track').getBoundingClientRect(); \
                   return { name: el.innerText.trim(), left: r.left, right: r.right, top: r.top, \
                     bottom: r.bottom, oneLine: r.height <= track.height + 1 }; \
                 });",
                Value::Null,
            )
            .await;
        let boxes = boxes.as_array().unwrap();
        let names: Vec<&str> = boxes.iter().map(|b| b["name"].as_str().unwrap()).collect();
        assert_eq!(
            names,
            ["お気に入り", "ライブ表示", "ショートNG", "投稿NG"],
            "{at}: the switches are the four settings in order"
        );
        let n = |b: &Value, key: &str| b[key].as_f64().unwrap();
        for b in boxes {
            assert!(
                n(b, "left") >= 0.0
                    && n(b, "right") <= f64::from(width)
                    && b["oneLine"] == json!(true),
                "{at}: each switch is inside the page with its label on one line: {b}"
            );
        }
        for (i, a) in boxes.iter().enumerate() {
            for b in &boxes[i + 1..] {
                let over = n(a, "left") < n(b, "right")
                    && n(b, "left") < n(a, "right")
                    && n(a, "top") < n(b, "bottom")
                    && n(b, "top") < n(a, "bottom");
                assert!(!over, "{at}: no switch covers another: {a} {b}");
            }
        }
        // on: the track takes the accent colour and the thumb sits at the right
        let on = page
            .js(
                &format!(
                    "const el = {SWITCH}; \
                     const probe = document.body.appendChild(document.createElement('i')); \
                     probe.style.color = 'var(--c-accent)'; \
                     const accent = getComputedStyle(probe).color; \
                     probe.remove(); \
                     const track = el.querySelector('.toggle-track'); \
                     const thumb = el.querySelector('.toggle-thumb').getBoundingClientRect(); \
                     const t = track.getBoundingClientRect(); \
                     return {{ accent: getComputedStyle(track).backgroundColor === accent, \
                       thumbRight: thumb.left - t.left > t.right - thumb.right }};"
                ),
                json!("投稿NG"),
            )
            .await;
        assert!(
            on["accent"] == json!(true) && on["thumbRight"] == json!(true),
            "{at}: an ON switch is drawn as on: {on}"
        );
    }
}

// ---- the focus ----

/// Clicks the field `selector` and has it show one accent line and no ring.
async fn one_line(page: &Page, name: &str, selector: &str) {
    click(page, selector).await;
    page.until(
        &format!("{name} has the focus"),
        "return document.activeElement === document.querySelector(arguments[0])",
        json!(selector),
    )
    .await;
    let focused = page.js(FOCUSED, Value::Null).await;
    assert!(
        focused["ring"] == json!(0) && focused["accentBorder"] == json!(true),
        "{name}: one accent line, no ring: {focused}"
    );
}

async fn focus_lines(page: Arc<Page>, server: Arc<Server>) {
    for scheme in ["dark", "light"] {
        page.look(scheme, 1280, 800).await;
        page.open(&server.url("/channels")).await;
        one_line(&page, "channel id", "[placeholder^='チャンネルID']").await;
        one_line(
            &page,
            "channel search",
            "[placeholder='チャンネル名で検索']",
        )
        .await;

        page.open(&server.url("/settings")).await;
        one_line(&page, "new group name", "[placeholder='新しいグループ名']").await;
        click(&page, ".group-name").await;
        one_line(&page, "group rename", ".edit-input").await;

        // reached by keyboard, a button and a checkbox keep the ring
        page.js(
            "[...document.querySelectorAll('button')].find((el) => el.innerText.trim() === '割当').click()",
            Value::Null,
        )
        .await;
        shown(&page, ".assign-row input[type=checkbox]").await;
        page.js(
            "document.querySelector(\"[placeholder='新しいグループ名']\").focus()",
            Value::Null,
        )
        .await;
        let (mut button, mut checkbox) = (None, None);
        for _ in 0..20 {
            if button.is_some() && checkbox.is_some() {
                break;
            }
            page.key("Tab").await;
            let focused = page.js(FOCUSED, Value::Null).await;
            let ring = focused["ring"].as_f64();
            match focused["el"].as_str().unwrap() {
                "button" => button = button.or(ring),
                "input[checkbox]" => checkbox = checkbox.or(ring),
                _ => {}
            }
        }
        assert_eq!(
            button,
            Some(2.0),
            "{scheme}: a button reached by keyboard keeps the ring"
        );
        assert_eq!(
            checkbox,
            Some(2.0),
            "{scheme}: a checkbox reached by keyboard keeps the ring"
        );

        // the group select replaces the tabs on a phone
        page.look(scheme, 400, 800).await;
        page.open(&server.url("/")).await;
        shown(&page, ".video-card").await;
        page.js(
            "document.querySelector('select.group-select').focus()",
            Value::Null,
        )
        .await;
        let focused = page.js(FOCUSED, Value::Null).await;
        assert!(
            focused["ring"] == json!(0) && focused["accentBorder"] == json!(true),
            "{scheme}: group select: one accent line, no ring: {focused}"
        );
    }
}

// ---- what the app that hosts the page keeps on screen ----

async fn header_kept(page: Arc<Page>, server: Arc<Server>) {
    for width in [400, 1024] {
        page.look("dark", width, 800).await;
        for path in [
            "/",
            "/group/1",
            "/group/2",
            "/history",
            "/channels",
            "/settings",
        ] {
            page.open(&server.url(path)).await;
            shown(&page, ".menu-button").await;
            let kept = page
                .js(
                    "return [...document.querySelectorAll('[data-video-host-keep]')].map((el) => { \
                       const shown = (selector) => !!el.querySelector(selector)?.getClientRects().length; \
                       const box = el.getBoundingClientRect(); \
                       return { groups: shown('.nav-tabs') || shown('.group-select'), \
                         menu: shown('.menu-button'), \
                         atTop: box.top === 0 && box.left === 0 && box.width === window.innerWidth }; \
                     });",
                    Value::Null,
                )
                .await;
            assert!(
                kept.as_array().unwrap().len() == 1
                    && kept[0]["groups"] == json!(true)
                    && kept[0]["menu"] == json!(true)
                    && kept[0]["atTop"] == json!(true),
                "{width}px {path}: one marked element at the top edge holds the group switch and the menu: {kept}"
            );
        }
        page.open(&server.url("/login")).await;
        shown(&page, "main").await;
        let marked = page
            .js(
                "return document.querySelectorAll('header, [data-video-host-keep]').length",
                Value::Null,
            )
            .await;
        assert_eq!(
            marked,
            json!(0),
            "{width}px: a page without the header marks nothing"
        );
    }
}

// ---- the pull ----

/// A finger drawn from `from` to `to` in ten moves, a frame apart; it stays on the screen.
async fn drag(page: &Page, from: (f64, f64), to: (f64, f64)) {
    page.touch("touchStart", from.0, from.1).await;
    for i in 1..=10 {
        let f = f64::from(i) / 10.0;
        page.touch(
            "touchMove",
            from.0 + (to.0 - from.0) * f,
            from.1 + (to.1 - from.1) * f,
        )
        .await;
        tokio::time::sleep(Duration::from_millis(16)).await;
    }
}

/// How many times the page has asked for the feed.
const LOADS: &str =
    "return performance.getEntriesByType('resource').filter((e) => e.name.includes('/api/feed')).length";
/// How far the strip of the pull is open.
const STRIP: &str = "return document.querySelector('.pull').getBoundingClientRect().height";

/// Opens the feed on a screen that takes touches, and starts to record the moves of the
/// finger and whether the page took each for itself.
async fn open_feed(page: &Page, server: &Server, scheme: &str, width: u32, host: bool) {
    page.look(scheme, width, 800).await;
    page.touches(true).await;
    page.open(&server.url("/")).await;
    shown(page, ".video-card").await;
    page.js(
        "if (arguments[0]) document.documentElement.dataset.videoHost = '1'; \
         window.__sameDocument = true; window.__moves = []; \
         window.addEventListener('touchmove', (e) => window.__moves.push(e.defaultPrevented));",
        json!(host),
    )
    .await;
    page.until("the feed is loaded", &format!("{LOADS} === 1"), Value::Null)
        .await;
}

async fn pull_reloads(page: Arc<Page>, server: Arc<Server>) {
    for (name, scheme, width, host) in [
        ("phone, dark", "dark", 400, false),
        ("phone, light, inside the host app", "light", 400, true),
        ("tablet, dark", "dark", 1024, false),
        ("tablet, light, inside the host app", "light", 1024, true),
    ] {
        open_feed(&page, &server, scheme, width, host).await;
        let x = f64::from(width) / 2.0;
        assert_eq!(
            page.js(STRIP, Value::Null).await,
            json!(0),
            "{name}: nothing shows before a pull"
        );

        // a little way down: the strip opens and says what a pull does
        drag(&page, (x, 300.0), (x, 360.0)).await;
        page.until(
            &format!("{name}: the strip says 引いて更新"),
            "return document.querySelector('.pull').innerText.trim() === '引いて更新'",
            Value::Null,
        )
        .await;
        let shallow = page.js(STRIP, Value::Null).await.as_f64().unwrap();
        assert!(
            shallow > 0.0,
            "{name}: the strip opens as the finger moves: {shallow}"
        );
        page.touch("touchEnd", x, 360.0).await;
        page.until(
            &format!("{name}: the strip shuts"),
            &format!("{STRIP} === 0"),
            Value::Null,
        )
        .await;
        assert_eq!(
            page.js(LOADS, Value::Null).await,
            json!(1),
            "{name}: a short pull loads nothing"
        );

        // past the threshold: it says so, and letting go loads
        drag(&page, (x, 300.0), (x, 520.0)).await;
        page.until(
            &format!("{name}: the strip says 離して更新"),
            "return document.querySelector('.pull').innerText.trim() === '離して更新'",
            Value::Null,
        )
        .await;
        assert_eq!(
            page.js(LOADS, Value::Null).await,
            json!(1),
            "{name}: nothing loads while the finger is down"
        );
        page.touch("touchEnd", x, 520.0).await;
        page.until(
            &format!("{name}: the feed is loaded again"),
            &format!("{LOADS} === 2"),
            Value::Null,
        )
        .await;
        page.until(
            &format!("{name}: the strip shuts after the load"),
            &format!("{STRIP} === 0 && document.querySelector('.pull').innerText.trim() === ''"),
            Value::Null,
        )
        .await;

        let after = page
            .js(
                "return { same: window.__sameDocument === true, \
                   taken: window.__moves.length > 0 && window.__moves.every(Boolean), \
                   contained: getComputedStyle(document.querySelector('main')).overscrollBehaviorY, \
                   path: location.pathname, cards: document.querySelectorAll('.video-card').length };",
                Value::Null,
            )
            .await;
        assert_eq!(
            after,
            json!({"same": true, "taken": true, "contained": "contain", "path": "/", "cards": IDS.len()}),
            "{name}: the browser's own pull gets no part of the gesture, and the page stays the feed"
        );
        assert_eq!(
            server.number("SELECT count(*) FROM user_videos WHERE is_hidden = 1"),
            2,
            "{name}: the pulls marked no video watched"
        );
        assert!(
            no_sideways_scroll(&page).await,
            "{name}: no sideways scroll"
        );
    }
}

async fn drag_away_from_top(page: Arc<Page>, server: Arc<Server>) {
    open_feed(&page, &server, "dark", 400, false).await;
    let top = "return document.querySelector('main').scrollTop";
    page.js(
        "document.querySelector('main').scrollTo(0, 420)",
        Value::Null,
    )
    .await;
    drag(&page, (200.0, 300.0), (200.0, 520.0)).await;
    page.touch("touchEnd", 200.0, 520.0).await;
    page.until(
        "the list scrolls back up",
        &format!("{top} < 420"),
        Value::Null,
    )
    .await;
    let scrolled = page.js(top, Value::Null).await.as_f64().unwrap();
    assert!(
        scrolled > 0.0,
        "the list scrolled back up, short of its top: {scrolled}"
    );
    assert_eq!(
        page.js(STRIP, Value::Null).await,
        json!(0),
        "the strip stayed shut"
    );
    tokio::time::sleep(Duration::from_millis(200)).await;
    assert_eq!(
        page.js(LOADS, Value::Null).await,
        json!(1),
        "nothing was loaded"
    );

    // the feed of a group keeps the browser's overscroll in as well; a page without the pull
    // leaves it alone
    let contained = "return getComputedStyle(document.querySelector('main')).overscrollBehaviorY";
    page.open(&server.url("/group/1")).await;
    shown(&page, ".video-card").await;
    assert_eq!(
        page.js(contained, Value::Null).await,
        json!("contain"),
        "the feed of a group contains overscroll"
    );
    page.open(&server.url("/history")).await;
    shown(&page, ".video-card").await;
    assert_eq!(
        page.js(contained, Value::Null).await,
        json!("auto"),
        "a page without the pull leaves overscroll alone"
    );
    assert_eq!(
        page.js(
            "return document.querySelectorAll('.pull').length",
            Value::Null
        )
        .await,
        json!(0),
        "and has no strip"
    );
}

// ---- post card multi-image horizontal scroll and tap navigation ----

/// Inline SVG data URL so post images render with real dimensions without network requests.
fn svg_image(label: &str, fill: &str) -> String {
    format!(
        "data:image/svg+xml,%3Csvg xmlns=%27http://www.w3.org/2000/svg%27 width=%27400%27 height=%27400%27%3E\
         %3Crect width=%27400%27 height=%27400%27 fill=%27{fill}%27/%3E\
         %3Ctext x=%27200%27 y=%27210%27 font-size=%2748%27 text-anchor=%27middle%27 fill=%27white%27%3E{label}%3C/text%3E\
         %3C/svg%3E"
    )
}

/// Seeds a multi-image feed post and a hidden multi-image post for history tests.
fn seed_posts(server: &Server) {
    let now = chrono::Utc::now().timestamp();
    let images = serde_json::to_string(&[
        svg_image("1", "%23334"),
        svg_image("2", "%23343"),
        svg_image("3", "%23433"),
    ])
    .unwrap();
    let content =
        "投稿の本文です\n詳細 https://example.com/post-ref\n3行目\n4行目\n5行目\n6行目\n7行目\n8行目";
    server.sql(&format!(
        "INSERT INTO posts (id, channel_id, content, image_urls, published_at) VALUES
           ('UgkxMultiPost1', '{CHANNEL}', '{content}', '{images}', {feed_at}),
           ('UgkxHistPost1', '{CHANNEL}', '履歴の投稿です', '{images}', {hist_at});
         INSERT INTO user_posts (user_id, post_id, is_hidden, created_at) VALUES
           (1, 'UgkxHistPost1', 1, {hist_at});",
        feed_at = now - 60,
        hist_at = now - 7_200,
    ));
}

/// Enables host handover mode and records host messages and external link clicks.
async fn install_post_probes(page: &Page) {
    page.js(
        "document.documentElement.dataset.videoHost = '1'; \
         window.__handedOver = []; window.__followed = []; \
         window.addEventListener('message', (e) => { \
           if (e.data?.source === 'youtube-sub-feed') window.__handedOver.push(e.data); \
         }); \
         window.addEventListener('click', (e) => { \
           const a = e.target?.closest?.('a'); \
           if (!a || e.defaultPrevented) return; \
           const href = a.getAttribute('href') || ''; \
           if (href.startsWith('http')) { \
             window.__followed.push(href); \
             e.preventDefault(); \
           } \
         });",
        Value::Null,
    )
    .await;
}

/// Verifies multi-image horizontal touch scrolling without group switch or pull-to-refresh.
async fn check_feed_post_horizontal_scroll(page: &Page, scheme: &str) {
    let gallery = page
        .js(
            "const el = document.querySelector('.post-card .images'); \
             const r = el.getBoundingClientRect(); \
             return { left: r.left, right: r.right, y: r.top + r.height / 2, \
               scrollWidth: el.scrollWidth, clientWidth: el.clientWidth, scrollLeft: el.scrollLeft };",
            Value::Null,
        )
        .await;
    assert!(
        gallery["scrollWidth"].as_f64().unwrap() > gallery["clientWidth"].as_f64().unwrap(),
        "{scheme}: multi-image strip overflows horizontally so 2nd image can be scrolled: {gallery}"
    );
    assert_eq!(
        gallery["scrollLeft"],
        json!(0),
        "{scheme}: multi-image strip starts at scrollLeft 0"
    );

    let y = gallery["y"].as_f64().unwrap();
    let from_x = gallery["right"].as_f64().unwrap() - 24.0;
    let to_x = gallery["left"].as_f64().unwrap() + 24.0;
    drag(page, (from_x, y), (to_x, y)).await;
    page.touch("touchEnd", to_x, y).await;
    page.until(
        &format!("{scheme}: horizontal swipe scrolls .images to the 2nd image"),
        "return document.querySelector('.post-card .images').scrollLeft > 50",
        Value::Null,
    )
    .await;
    assert_eq!(
        page.js("return location.pathname", Value::Null).await,
        json!("/"),
        "{scheme}: horizontal swipe on .images does not switch group tabs"
    );
    assert_eq!(
        page.js(STRIP, Value::Null).await,
        json!(0),
        "{scheme}: horizontal swipe on .images does not open pull-to-refresh"
    );
    assert_eq!(
        page.js("return window.__handedOver.length", Value::Null)
            .await,
        json!(0),
        "{scheme}: horizontal swipe on .images does not trigger card tap"
    );
}

/// Verifies card tap, image tap, inline link, expand button, and channel link do not conflict.
async fn check_feed_post_tap_controls(page: &Page, scheme: &str) {
    click(page, ".post-card .time").await;
    page.until(
        &format!("{scheme}: tapping post card hands post URL over to host"),
        "return window.__handedOver.length === 1",
        Value::Null,
    )
    .await;
    assert_eq!(
        page.js("return window.__handedOver[0]", Value::Null).await,
        json!({
            "source": "youtube-sub-feed",
            "type": "open-video",
            "id": "UgkxMultiPost1",
            "url": "https://www.youtube.com/post/UgkxMultiPost1",
        }),
        "{scheme}: card tap sends expected open-video payload for post"
    );

    click(page, ".post-card .images").await;
    page.until(
        &format!("{scheme}: tapping an image in .images hands post URL over to host"),
        "return window.__handedOver.length === 2",
        Value::Null,
    )
    .await;
    assert_eq!(
        page.js("return window.__handedOver[1].url", Value::Null)
            .await,
        json!("https://www.youtube.com/post/UgkxMultiPost1"),
        "{scheme}: image tap hands over the post URL"
    );

    click(page, ".post-card .content a.link").await;
    page.until(
        &format!("{scheme}: tapping inline link opens that link instead of the post"),
        "return window.__followed.length === 1",
        Value::Null,
    )
    .await;
    assert_eq!(
        page.js("return window.__followed[0]", Value::Null).await,
        json!("https://example.com/post-ref"),
        "{scheme}: inline link click targets its own URL"
    );
    assert_eq!(
        page.js("return window.__handedOver.length", Value::Null)
            .await,
        json!(2),
        "{scheme}: inline link click did not also open the post"
    );

    click(page, ".post-card button.more").await;
    page.until(
        &format!("{scheme}: 続きを読む expands the post body"),
        "return document.querySelector('.post-card button.more')?.innerText.trim() === '閉じる'",
        Value::Null,
    )
    .await;
    assert_eq!(
        page.js("return window.__handedOver.length", Value::Null)
            .await,
        json!(2),
        "{scheme}: expanding text did not open the post"
    );

    click(page, ".post-card a.channel").await;
    page.until(
        &format!("{scheme}: channel link navigates to channel detail"),
        "return location.pathname === arguments[0]",
        json!(format!("/channel/{CHANNEL}")),
    )
    .await;
    assert_eq!(
        page.js("return window.__handedOver.length", Value::Null)
            .await,
        json!(2),
        "{scheme}: channel link did not open the post"
    );
}

/// Verifies horizontal multi-image scrolling and non-conflicting taps on a feed post card.
async fn check_feed_post_interactions(page: &Page, server: &Server, scheme: &str) {
    page.look(scheme, 400, 800).await;
    page.touches(true).await;
    page.open(&server.url("/")).await;
    shown(page, ".post-card .images .image-link").await;

    assert!(
        no_sideways_scroll(page).await,
        "{scheme}: feed with multi-image post does not scroll the page sideways"
    );
    assert_eq!(
        page.js(
            "return document.querySelectorAll('.post-card .reply, .post-card .actions').length",
            Value::Null,
        )
        .await,
        json!(0),
        "{scheme}: reply button is removed from post cards"
    );
    install_post_probes(page).await;
    check_feed_post_horizontal_scroll(page, scheme).await;
    check_feed_post_tap_controls(page, scheme).await;
}

/// Verifies feed hide, history tap/restore, and desktop keyboard focus ring on post cards.
async fn check_post_hide_history_and_focus(page: &Page, server: &Server) {
    page.look("dark", 400, 800).await;
    page.open(&server.url("/")).await;
    shown(page, ".post-card button.post-state").await;
    install_post_probes(page).await;
    click(page, ".post-card button.post-state").await;
    page.until(
        "もう見た hides the post card from the feed",
        "return document.querySelectorAll('.post-card').length === 0",
        Value::Null,
    )
    .await;
    assert_eq!(
        page.js("return window.__handedOver.length", Value::Null)
            .await,
        json!(0),
        "もう見た did not trigger card tap"
    );

    page.open(&server.url("/history")).await;
    shown(page, ".history .post-card").await;
    assert!(
        no_sideways_scroll(page).await,
        "history with multi-image post does not scroll the page sideways"
    );
    assert_eq!(
        page.js(
            "return document.querySelectorAll('.history .post-card .reply').length",
            Value::Null,
        )
        .await,
        json!(0),
        "history post card has no reply button"
    );
    install_post_probes(page).await;
    click(page, ".history .post-card .time").await;
    page.until(
        "tapping post card in history opens post via host handover",
        "return window.__handedOver.length === 1",
        Value::Null,
    )
    .await;
    let opened_url = page
        .js("return window.__handedOver[0].url", Value::Null)
        .await;
    assert!(
        opened_url
            .as_str()
            .unwrap()
            .starts_with("https://www.youtube.com/post/"),
        "history post card opened a YouTube post URL: {opened_url}"
    );
    let before_count = page
        .js(
            "return document.querySelectorAll('.history .post-card').length",
            Value::Null,
        )
        .await
        .as_u64()
        .unwrap();
    click(page, ".history .post-card button.post-state").await;
    page.until(
        "復元 removes the restored post from history",
        "return document.querySelectorAll('.history .post-card').length === arguments[0]",
        json!(before_count - 1),
    )
    .await;
    assert_eq!(
        page.js("return window.__handedOver.length", Value::Null)
            .await,
        json!(1),
        "復元 did not trigger card tap"
    );

    page.look("dark", 1280, 800).await;
    page.touches(false).await;
    page.open(&server.url("/")).await;
    shown(page, ".post-card a.post-link").await;
    assert!(
        no_sideways_scroll(page).await,
        "desktop feed with multi-image post does not scroll sideways"
    );
    page.js(
        "document.querySelector('.kind-bar button:last-child').focus()",
        Value::Null,
    )
    .await;
    page.key("Tab").await;
    page.until(
        "Tab moves focus to the post card link",
        "return document.activeElement?.classList.contains('post-link') === true",
        Value::Null,
    )
    .await;
    let focused = page.js(FOCUSED, Value::Null).await;
    assert!(
        focused["ring"].as_f64().unwrap() > 0.0,
        "focused post card link shows the focus ring: {focused}"
    );
}

async fn post_card_scroll_and_tap(page: Arc<Page>, server: Arc<Server>) {
    seed_posts(&server);
    for scheme in ["dark", "light"] {
        check_feed_post_interactions(&page, &server, scheme).await;
    }
    check_post_hide_history_and_focus(&page, &server).await;
}

/// The tests, run concurrently across isolated `BrowserContext`s (up to `CONCURRENCY`).
const TESTS: &[Test] = &[
    test!(
        "投稿NG is reached and worked by keyboard, and shows the ring",
        switch_by_keyboard
    ),
    test!(
        "the four switches fit a phone and a desktop, dark and light",
        switches_fit
    ),
    test!(
        "a focused text field shows one line, a button and a checkbox the ring",
        focus_lines
    ),
    test!(
        "the header is the one part marked for the host to keep on screen",
        header_kept
    ),
    test!(
        "pulling the feed down past the threshold reloads it",
        pull_reloads
    ),
    test!(
        "away from the top a downward drag scrolls and reloads nothing",
        drag_away_from_top
    ),
    test!(
        "post card scrolls multiple images sideways and opens on tap without conflicting controls",
        post_card_scroll_and_tap
    ),
];

/// Which tests a run takes, as `cargo test` passes its words on: titles that hold any of the
/// words (all, when there are none), and none that hold a word after `--skip`; with
/// `--exact`, a word is a whole title. Other options are left alone.
fn chosen(args: &[String]) -> impl Fn(&str) -> bool {
    let mut words = Vec::new();
    let mut skipped = Vec::new();
    let mut exact = false;
    let mut args = args.iter();
    while let Some(arg) = args.next() {
        match arg.as_str() {
            "--skip" => skipped.extend(args.next().cloned()),
            "--exact" => exact = true,
            option if option.starts_with('-') => {}
            word => words.push(word.to_owned()),
        }
    }
    move |title: &str| {
        let holds = |word: &String| {
            if exact {
                title == word
            } else {
                title.contains(word.as_str())
            }
        };
        (words.is_empty() || words.iter().any(holds)) && !skipped.iter().any(holds)
    }
}

/// What a test that panicked said.
fn said(panic: &(dyn std::any::Any + Send)) -> String {
    panic
        .downcast_ref::<String>()
        .cloned()
        .or_else(|| panic.downcast_ref::<&str>().map(|&said| said.to_owned()))
        .unwrap_or_default()
}

#[tokio::main]
async fn main() -> std::process::ExitCode {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let chosen = chosen(&args);
    let tests: Vec<&Test> = TESTS.iter().filter(|test| chosen(test.0)).collect();
    if args.iter().any(|arg| arg == "--list") {
        for (title, _) in &tests {
            println!("{title}: test");
        }
        return std::process::ExitCode::SUCCESS;
    }
    println!("\nrunning {} tests", tests.len());
    if tests.is_empty() {
        return std::process::ExitCode::SUCCESS;
    }
    let began = Instant::now();
    let browser = Arc::new(Browser::start().await);
    let limit = Arc::new(Semaphore::new(CONCURRENCY));

    let mut handles = Vec::with_capacity(tests.len());
    for &(title, test) in &tests {
        let browser = Arc::clone(&browser);
        let limit = Arc::clone(&limit);
        handles.push(tokio::spawn(async move {
            let _permit = limit.acquire_owned().await.unwrap();
            let server = Arc::new(Server::start().await);
            let page = Arc::new(browser.new_page().await);
            page.block(&ELSEWHERE).await;
            // each test begins in an isolated BrowserContext in a window of 1280 by 720 in the
            // light, that takes no touches
            page.open(&server.url("/api/health")).await;
            page.look("light", 1280, 720).await;
            page.touches(false).await;
            let started = Instant::now();
            let ran = tokio::spawn(test(Arc::clone(&page), Arc::clone(&server))).await;
            let took = started.elapsed().as_secs_f64();
            page.close().await;
            (title, ran, took)
        }));
    }

    let mut failed = Vec::new();
    for handle in handles {
        let (title, ran, took) = handle.await.unwrap();
        match ran {
            Ok(()) => println!("test {title} ... ok ({took:.2}s)"),
            Err(error) => {
                println!("test {title} ... FAILED: {}", said(&*error.into_panic()));
                failed.push(title);
            }
        }
    }
    Arc::try_unwrap(browser).ok().unwrap().close().await;
    let seconds = began.elapsed().as_secs_f64();
    let count = tests.len();
    if failed.is_empty() {
        println!("\ntest result: ok. {count} passed; 0 failed; finished in {seconds:.2}s\n");
        std::process::ExitCode::SUCCESS
    } else {
        println!("\nfailures:");
        for title in &failed {
            println!("    {title}");
        }
        println!(
            "\ntest result: FAILED. {} passed; {} failed; finished in {seconds:.2}s\n",
            count - failed.len(),
            failed.len()
        );
        std::process::ExitCode::from(101)
    }
}
