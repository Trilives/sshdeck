import assert from "node:assert/strict";
import { before, after, test } from "node:test";
import { spawn } from "node:child_process";
import { createServer } from "node:net";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";
import { installTauriFixture } from "./tauri-fixture.mjs";

let server, browser, baseUrl;
before(async () => {
  const reservation = createServer();
  await new Promise((resolve) => reservation.listen(0, "127.0.0.1", resolve));
  const port = reservation.address().port;
  await new Promise((resolve) => reservation.close(resolve));
  baseUrl = `http://127.0.0.1:${port}`;
  server = spawn(
    process.execPath,
    [
      fileURLToPath(
        new URL("../node_modules/vite/bin/vite.js", import.meta.url),
      ),
      "--host",
      "127.0.0.1",
      "--port",
      String(port),
      "--strictPort",
    ],
    {
      cwd: fileURLToPath(new URL("..", import.meta.url)),
      windowsHide: true,
      stdio: "ignore",
    },
  );
  const deadline = Date.now() + 15_000;
  for (;;) {
    try {
      if ((await fetch(baseUrl)).ok) break;
    } catch {}
    if (Date.now() >= deadline) throw new Error("Vite did not start");
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  browser = await chromium.launch({
    channel:
      process.env.PLAYWRIGHT_CHANNEL ||
      (process.platform === "win32" ? "msedge" : undefined),
    headless: true,
  });
});
after(async () => {
  await browser?.close();
  server?.kill();
});

async function withPage(run, { connectLocal = true } = {}) {
  const context = await browser.newContext({
    viewport: { width: 1280, height: 800 },
  });
  await context.addInitScript(installTauriFixture);
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  try {
    await page.goto(baseUrl);
    await page.getByRole("button", { name: "文件传输", exact: true }).click();
    if (connectLocal) {
      const connect = page.getByRole("button", { name: "连接", exact: true });
      await connect.first().click();
      await page.getByTitle("C:\\Regression", { exact: true }).first().waitFor();
      await connect.first().click();
      await page.getByTitle("C:\\Regression", { exact: true }).nth(1).waitFor();
    }
    await run(page, errors);
  } finally {
    await context.close();
  }
}
async function chooseHost(page, id) {
  await page.locator("button[aria-expanded]").first().click();
  await page
    .getByRole("button", {
      name: id ? `Remote ${id} 127.0.0.1` : "本机",
      exact: true,
    })
    .click();
}

test("the sidebar centers its navigation and remembers the dragged width", () =>
  withPage(async (page, errors) => {
    await page.setViewportSize({ width: 980, height: 640 });
    const sidebar = page.getByRole("navigation");
    const divider = page.getByRole("separator", { name: "调整侧栏宽度" });
    const menu = await sidebar.boundingBox();
    const settings = await sidebar.getByRole("button", { name: "设置", exact: true }).boundingBox();
    const guide = await sidebar.getByRole("button", { name: "使用说明", exact: true }).boundingBox();
    assert.equal(await sidebar.getByRole("button").count(), 7);
    assert.equal(settings.x, guide.x);
    assert.ok(settings.y + settings.height < guide.y);
    assert.equal(menu.y + menu.height / 2, 320);
    const home = sidebar.getByRole("button", { name: "主页", exact: true });
    assert.equal(await home.evaluate((button) => getComputedStyle(button).fontSize), "14px");
    assert.equal(await divider.getAttribute("aria-valuenow"), "232");
    assert.equal(await divider.locator("*").count(), 0);

    const { x, y, width } = await divider.boundingBox();
    const edge = x + width / 2;
    await page.mouse.move(edge, y + 275);
    await page.mouse.down();
    await page.mouse.move(edge + 36, y + 275, { steps: 5 });
    await page.mouse.up();
    await divider.and(page.locator('[aria-valuenow="268"]')).waitFor();
    await page.reload();
    await divider.and(page.locator('[aria-valuenow="268"]')).waitFor();

    await divider.focus();
    await page.keyboard.press("Home");
    await divider.and(page.locator('[aria-valuenow="192"]')).waitFor();
    await sidebar.getByRole("button", { name: "使用说明", exact: true }).click();
    await page.getByRole("heading", { name: "使用说明", level: 1 }).waitFor();
    assert.deepEqual(errors, []);
  }));

test("weekly update checks survive restarts, catch up in the tray and stay silent offline", () =>
  withPage(async (page, errors) => {
    const day = 86_400_000;
    const badge = page.locator("aside").getByText("NEW", {exact:true});
    const checks = () => page.evaluate(() => window.fixture.requests.filter(x => x.command === "check_update").map(x=>x.channel));
    await page.clock.install();
    await page.evaluate(() => {
      localStorage.removeItem("sshdeck.updates");
      sessionStorage.setItem("sshdeck.fixture.offer","offline");
    });
    await page.reload();
    await page.waitForFunction(() => window.fixture.requests.some(x => x.command === "check_update"));
    assert.deepEqual(await checks(), ["preview"]);
    assert.equal(await page.getByText(/Offline/).count(),0);
    assert.equal(await badge.count(),0);
    await page.evaluate(() => sessionStorage.setItem("sshdeck.fixture.offer","0.5.0"));
    await page.reload();
    await page.getByRole("button",{name:"主页",exact:true}).waitFor();
    await page.clock.fastForward(6 * day);
    assert.deepEqual(await checks(), []);
    await page.clock.fastForward(day);
    await badge.waitFor();
    assert.deepEqual(await checks(), ["preview"]);
    await page.reload();
    await badge.waitFor();
    assert.deepEqual(await checks(), []);
    assert.equal(await page.locator("main > div > section").getByText(/发现新版本/).count(),0);
    await page.getByRole("separator",{name:"调整侧栏宽度"}).press("Home");
    const title = await page.locator("aside").getByText("SSHDeck",{exact:true}).boundingBox();
    const box = await badge.boundingBox();
    assert.ok(box.x >= title.x + title.width && box.x + box.width < 192);
    assert.ok(box.y > title.y + title.height / 3);
    await badge.click();
    await page.locator("#software-update:focus").waitFor();
    await page.getByText("发现新版本 0.5.0",{exact:true}).waitFor();
    const channel = page.getByRole("combobox",{name:"更新通道"});
    await channel.selectOption("stable");
    await badge.waitFor({state:"hidden"});
    await channel.selectOption("preview");
    await badge.waitFor();
    assert.deepEqual(await checks(), []);
    await page.evaluate(() => sessionStorage.setItem("sshdeck.fixture.version","0.5.0"));
    await page.reload();
    await page.getByRole("button",{name:"设置",exact:true}).click();
    await page.getByText("0.5.0",{exact:true}).waitFor();
    assert.equal(await badge.count(),0);
    assert.deepEqual(await checks(), []);
    assert.deepEqual(errors, []);
  }, {connectLocal:false}));

test("manual checks bypass the weekly interval and the small update label follows the accent", () =>
  withPage(async (page, errors) => {
    await page.getByRole("button",{name:"设置",exact:true}).click();
    const check = page.getByRole("button",{name:"检查更新",exact:true});
    const badge = page.locator("aside").getByText("NEW",{exact:true});
    await page.evaluate(() => sessionStorage.setItem("sshdeck.fixture.offer","0.5.0"));
    await check.click();
    await badge.waitFor();
    const color = () => badge.evaluate(el => getComputedStyle(el).color);
    const blue = await color();
    await page.getByText("紫色",{exact:true}).click();
    await page.waitForFunction(() => document.documentElement.dataset.accent === "violet");
    assert.notEqual(await color(), blue);
    await page.evaluate(() => sessionStorage.removeItem("sshdeck.fixture.offer"));
    await check.click();
    await page.getByText("已是最新版本。").waitFor();
    assert.equal(await badge.count(),0);
    assert.deepEqual(await page.evaluate(() => window.fixture.requests.filter(x=>x.command==="check_update").map(x=>x.channel)),["preview","preview","preview"]);
    assert.deepEqual(errors, []);
  }, {connectLocal:false}));

test("only the saved update channel is checked and late offers cannot cross channels", () =>
  withPage(async (page, errors) => {
    await page.evaluate(() => {
      localStorage.removeItem("sshdeck.updates");
      sessionStorage.setItem("sshdeck.fixture.settings", JSON.stringify({updateChannel:"stable"}));
      sessionStorage.setItem("sshdeck.fixture.offer.stable","0.5.0");
      sessionStorage.setItem("sshdeck.fixture.offer.preview","0.6.0-beta.1");
    });
    await page.reload();
    const badge = page.locator("aside").getByText("NEW", {exact:true});
    await badge.click();
    await page.getByText("发现新版本 0.5.0",{exact:true}).waitFor();
    const channel = page.getByRole("combobox",{name:"更新通道"});
    const check = page.getByRole("button",{name:"检查更新",exact:true});
    await page.evaluate(() => { window.fixture.holdUpdate = true; });
    await check.click();
    await page.waitForFunction(() => !!window.fixture.releaseUpdate);
    await channel.selectOption("preview");
    await page.waitForFunction(() => JSON.parse(sessionStorage.getItem("sshdeck.fixture.settings")).updateChannel === "preview");
    await page.evaluate(() => {
      window.fixture.holdUpdate = false;
      window.fixture.releaseUpdate();
    });
    await check.click();
    await page.getByText("发现新版本 0.6.0-beta.1",{exact:true}).waitFor();
    assert.equal(await page.getByText("发现新版本 0.5.0",{exact:true}).count(),0);
    assert.deepEqual(await page.evaluate(() => window.fixture.requests.filter(x=>x.command==="check_update").map(x=>x.channel)),["stable","stable","preview"]);
    assert.deepEqual(errors, []);
  }, {connectLocal:false}));

test("long dashboard events keep the cards and connection actions within the window", () =>
  withPage(async (page, errors) => {
    await page.setViewportSize({ width: 980, height: 640 });
    const message = "[Remote ready/Web] exited with code 255: " +
      "channel 1: open failed: connect failed: ".repeat(20) +
      "x".repeat(300);
    await page.evaluate((message) => {
      const { hosts, logs, forward } = window.fixture;
      hosts[0].pinned = true;
      hosts[0].forwards = [forward("Web", "18000", "running")];
      logs.push({ level: "warning", timestamp: "2026-11-26 15:41:52", message });
    }, message);
    await page.getByRole("button", { name: "主页", exact: true }).click();
    const dashboard = page.locator("main > div > section");
    const event = dashboard.getByText(message, { exact: true });
    await event.waitFor();
    const card = (name) => dashboard.getByRole("heading", { name, exact: true }).locator("xpath=../..");
    const connections = await card("当前连接").boundingBox();
    const pinned = await card("置顶主机").boundingBox();
    assert.equal(pinned.width, connections.width, "one pinned host keeps the full card width");
    const dimensions = await dashboard.evaluate((element) => ({
      available: element.clientWidth,
      content: element.scrollWidth,
      right: element.getBoundingClientRect().left + element.clientWidth,
    }));
    assert.equal(dimensions.content, dimensions.available, "the dashboard must not scroll horizontally");
    assert.equal(await event.getAttribute("title"), message, "the full log is available on hover");
    for (const row of [["新建", "全部断开"], ["更改端口号", "在浏览器打开", "断开"], ["端口转发", "远程连接"]]) {
      let previousRight = 0;
      for (const name of row) {
        const action = await dashboard.getByRole("button", { name, exact: true }).boundingBox();
        assert.ok(action && action.x >= previousRight && action.x + action.width <= dimensions.right,
          row.join(", ") + " must fit in order on the dashboard");
        previousRight = action.x + action.width;
      }
    }
    assert.deepEqual(errors, []);
  }));

test("the dashboard remote connection dialog keeps long paths and their actions in view", () =>
  withPage(async (page, errors) => {
    await page.setViewportSize({ width: 980, height: 640 });
    const path = "/srv/projects/" + "long-remote-directory/".repeat(28) + "assets/";
    const medium = "/srv/projects/design-system/releases/0.4.5/frontend";
    await page.evaluate(({ path, medium }) => {
      window.fixture.hosts[0].pinned = true;
      window.fixture.hosts[0].name = "Remote ready " + "H".repeat(160);
      const labels = [path, medium, ...Array.from({ length: 10 }, (_, index) => "/home/test/older-" + index)];
      window.fixture.history.ready = labels.map((label, index) => ({
        id: "remote-directory-" + index,
        hostId: "ready",
        kind: "vscode",
        label,
        uri: "",
        detail: "",
        openedAt: 0,
      }));
    }, { path, medium });
    await page.getByRole("button", { name: "主页", exact: true }).click();
    const dashboard = page.locator("main > div > section");
    await dashboard.getByRole("button", { name: "远程连接", exact: true }).click();
    const dialog = page.getByRole("dialog", { name: /^远程连接 — Remote ready/ });
    const fullPath = dialog.getByText(path, { exact: true });
    await fullPath.waitFor();
    const bounds = await dialog.boundingBox();
    assert.ok(bounds && bounds.width === 512 && bounds.x >= 0 && bounds.x + bounds.width <= 980);
    assert.ok(await dialog.getByText(medium, { exact: true }).evaluate((element) =>
      [...element.children].every((part) => part.scrollWidth <= part.clientWidth)));
    assert.ok(await fullPath.evaluate((element) => {
      const [prefix, suffix] = element.children;
      return prefix.scrollWidth > prefix.clientWidth &&
        suffix.scrollWidth <= suffix.clientWidth &&
        suffix.textContent === "/assets/";
    }), "the path can shorten in the middle while the final directory remains visible");

    const close = await dialog.getByRole("button", { name: "关闭", exact: true }).boundingBox();
    assert.ok(close && close.x + close.width <= bounds.x + bounds.width);
    const row = fullPath.locator("xpath=ancestor::button[1]/..");
    for (const label of ["通过 VS Code 打开", "填入下方目录框（可继续编辑）"]) {
      const action = row.getByRole("button", { name: label, exact: true });
      const button = await action.boundingBox();
      assert.ok(button && button.x >= bounds.x && button.x + button.width <= bounds.x + bounds.width,
        label + " must stay inside the dialog");
      assert.equal((await action.textContent()).trim(), "", "row actions use icon-only buttons");
    }
    const footerVscode = dialog.getByRole("button", { name: "VS Code", exact: true });
    const footerBounds = await footerVscode.boundingBox();
    assert.ok(footerBounds && footerBounds.y + footerBounds.height <= bounds.y + bounds.height);
    const list = row.locator("..");
    await list.evaluate((element) => { element.scrollTop = element.scrollHeight; });
    assert.ok(await list.evaluate((element) => element.scrollTop > 0));
    assert.deepEqual(await footerVscode.boundingBox(), footerBounds);
    await page.setViewportSize({ width: 500, height: 540 });
    const narrow = await dialog.boundingBox();
    assert.ok(narrow && narrow.width < 512 && narrow.x >= 0 && narrow.x + narrow.width <= 500);
    await list.evaluate((element) => { element.scrollTop = 0; });
    await row.getByRole("button", { name: "填入下方目录框（可继续编辑）", exact: true }).click();
    assert.equal(await dialog.getByRole("textbox").inputValue(), path);
    await row.getByRole("button", { name: "通过 VS Code 打开", exact: true }).click();
    await page.waitForFunction((expectedPath) => window.fixture.requests.some(
      (request) => request.command === "vscode_open_path" && request.path === expectedPath,
    ), path);
    assert.deepEqual(errors, []);
  }));

test("typing a remote path filters recent folders in the dashboard and host card", () =>
  withPage(async (page, errors) => {
    const paths = ["/srv/Projects/Web", "/var/log", "/home/test/projects/api"];
    await page.evaluate((paths) => {
      window.fixture.hosts[0].pinned = true;
      window.fixture.history.ready = paths.map((label, index) => ({
        id: String(index), hostId: "ready", kind: index ? "terminal-path" : "vscode",
        label, uri: "", detail: "", openedAt: paths.length - index,
      }));
    }, paths);

    async function checkFilter(container) {
      const input = container.getByRole("textbox");
      const rows = container.locator('button span[title^="/"]');
      await rows.first().waitFor();
      await input.fill("  PROJ  ");
      assert.deepEqual(await rows.allTextContents(), [paths[0], paths[2]]);
      await input.fill("projects/a");
      assert.deepEqual(await rows.allTextContents(), [paths[2]]);
      await input.fill("/new/Folder");
      assert.deepEqual(await rows.allTextContents(), []);
      assert.ok(await container.getByText("没有匹配的历史目录。").isVisible());
      await input.clear();
      assert.deepEqual(await rows.allTextContents(), paths);
    }

    const nav = (name) => page.getByRole("navigation").getByRole("button", { name, exact: true }).click();
    await nav("主页");
    await page.locator("main > div > section").getByRole("button", { name: "远程连接", exact: true }).click();
    await checkFilter(page.getByRole("dialog"));
    await page.keyboard.press("Escape");

    await nav("远程连接");
    const main = page.locator("main");
    await main.getByRole("button", { name: /^Remote ready\b/ }).click();
    await checkFilter(main);
    await main.getByRole("textbox").fill("/new/Folder");
    await main.getByRole("button", { name: "终端", exact: true }).click();
    await main.getByText("/new/Folder", { exact: true }).waitFor();
    assert.deepEqual(errors, []);
  }, { connectLocal: false }));

test("a stalled VS Code update does not keep the history dialog open or block navigation", () =>
  withPage(async (page, errors) => {
    await page.evaluate(() => {
      window.fixture.hosts[0].pinned = true;
      window.fixture.holdVscode = true;
    });
    const button = name => page.getByRole("button", { name, exact: true });
    await button("主页").click();
    await page.locator("main > div > section").getByRole("button", { name: "远程连接", exact: true }).click();
    await page.getByRole("dialog").getByRole("button", { name: "VS Code", exact: true }).click();
    await page.waitForFunction(() => !!window.fixture.releaseVscode);
    await page.getByRole("dialog").waitFor({ state: "hidden", timeout: 2000 });
    await button("设置").click();
    await page.getByRole("switch", { name: "云同步" }).waitFor();
    await page.evaluate(() => window.fixture.releaseVscode());
    await page.waitForFunction(() => window.fixture.requests.some(x => x.command === "vscode_open_path"));
    assert.ok(await page.getByRole("switch", { name: "云同步" }).isVisible());
    assert.deepEqual(errors, []);
  }, { connectLocal: false }));

test("the dashboard plus menu opens each workflow on its sidebar page", () =>
  withPage(async (page, errors) => {
    await page.setViewportSize({ width: 980, height: 640 });
    const home = page.getByRole("button", { name: "主页", exact: true });
    const plus = page.getByRole("button", { name: "新建", exact: true });
    const menu = plus.locator("..");
    await home.click();
    const connectionCard = plus.locator("xpath=ancestor::section[1]");
    assert.deepEqual(await connectionCard.evaluate((card) => {
      const style = getComputedStyle(card);
      return [style.zIndex, style.backdropFilter];
    }), ["auto", "none"], "the menu can float without raising the connection card's shadow");
    assert.equal(await plus.textContent(), "", "the create button shows only its icon");
    await plus.press("Enter");
    assert.equal(await plus.getAttribute("aria-expanded"), "true");
    await menu.getByRole("button", { name: "端口转发", exact: true }).press("Escape");
    assert.equal(await plus.getAttribute("aria-expanded"), "false");
    assert.ok(await plus.evaluate((button) => button === document.activeElement));

    await plus.click();
    await menu.getByRole("button", { name: "新建主机", exact: true }).click();
    await page.getByRole("heading", { name: "远程连接", exact: true }).waitFor();
    const hostDialog = page.getByRole("dialog", { name: "新建主机", exact: true });
    await hostDialog.getByRole("button", { name: "取消", exact: true }).click();

    await page.evaluate(() => {
      const hosts = window.fixture.hosts;
      const target = hosts.pop();
      const fillers = Array.from({ length: 12 }, (_, index) => ({
        ...hosts[0], id: "filler-" + index, name: "Filler " + index,
      }));
      target.forwards = [{
        id: "saved-forward",
        name: "已有转发",
        mode: "local",
        status: "stopped",
        bindDisplay: "127.0.0.1:18000",
        targetDisplay: "127.0.0.1:8000",
      }];
      hosts.push(...fillers, target);
    });
    await home.click();
    await plus.click();
    await menu.getByRole("button", { name: "端口转发", exact: true }).click();
    await page.getByRole("heading", { name: "端口转发管理", exact: true }).waitFor();
    const picker = page.getByRole("dialog", { name: "选择转发主机", exact: true });
    await picker.getByRole("button", { name: /^Filler 11 / }).waitFor();
    await picker.getByRole("textbox", { name: "搜索主机名称或地址" }).fill("Remote slow");
    const choices = picker.getByRole("button", { name: /^Remote / });
    assert.equal(await choices.count(), 1);
    await choices.first().click();
    await picker.waitFor({ state: "hidden" });
    const card = page.getByRole("region", { name: "Remote slow", exact: true });
    await card.getByText("已有转发", { exact: true }).waitFor();
    await page.waitForFunction(() => document.activeElement?.closest("#forwarding-host-slow"));
    const scrolled = await page.locator("main > div > section").evaluate((element) => element.scrollTop);
    assert.ok(scrolled > 0, "the selected host is scrolled into view");
    await card.getByRole("button", { name: "新建端口转发", exact: true }).click();
    await page.getByRole("heading", { name: "端口转发", exact: true }).waitFor();

    const mode = page.getByRole("combobox", { name: "模式", exact: true });
    const address = page.getByRole("textbox", { name: /^本机地址/ });
    const port = page.getByRole("textbox", { name: /^本机端口/ });
    const target = page.getByRole("textbox", { name: /^远端地址/ });
    const targetPort = page.getByRole("textbox", { name: /^远程端口/ });
    for (const value of ["local", "remote", "dynamic"]) {
      await mode.selectOption(value);
      const pairs = [[page.getByRole("textbox", { name: "名称", exact: true }), mode], [address, port]];
      if (value === "dynamic") {
        assert.equal(await target.count(), 0);
      } else {
        pairs.push([target, targetPort]);
      }
      for (const [left, right] of pairs) {
        const [leftBounds, rightBounds] = await Promise.all([left.boundingBox(), right.boundingBox()]);
        assert.ok(leftBounds && rightBounds && leftBounds.y === rightBounds.y,
          value + " fields must align even when their hints wrap differently");
      }
    }
    assert.deepEqual(errors, []);
  }));

test("the dashboard forwarding shortcut offers to add the first host", () =>
  withPage(async (page, errors) => {
    await page.evaluate(() => window.fixture.hosts.splice(0));
    await page.getByRole("button", { name: "主页", exact: true }).click();
    const plus = page.getByRole("button", { name: "新建", exact: true });
    await plus.click();
    await plus.locator("..").getByRole("button", { name: "端口转发", exact: true }).click();
    const picker = page.getByRole("dialog", { name: "选择转发主机", exact: true });
    await picker.getByRole("button", { name: "新建主机", exact: true }).click();
    await page.getByRole("dialog", { name: "新建主机", exact: true }).waitFor();
    await page.getByRole("heading", { name: "远程连接", exact: true }).waitFor();
    assert.equal(await picker.count(), 0);
    assert.deepEqual(errors, []);
  }));

test("appearance saves independently and system mode responds to live changes", () =>
  withPage(async (page, errors) => {
    const settings = page.getByRole("button", { name: "设置", exact: true });
    await page.emulateMedia({ colorScheme: "dark" });
    await settings.click();
    assert.equal(await page.getByRole("radio", { name: "浅色", exact: true }).isChecked(), true);
    assert.equal(await page.getByRole("radio", { name: "蓝色", exact: true }).isChecked(), true);
    assert.equal(await page.locator("html").evaluate((root) => root.classList.contains("dark")), false);

    await page.getByText("跟随系统", { exact: true }).click();
    await page.waitForFunction(() => document.documentElement.classList.contains("dark"));
    await page.emulateMedia({ colorScheme: "light" });
    await page.waitForFunction(() => !document.documentElement.classList.contains("dark"));

    for (const [label, accent, background] of [
      ["紫色", "violet", "rgb(124, 58, 237)"],
      ["蓝色", "blue", "rgb(37, 99, 235)"],
      ["深橙", "orange", "rgb(166, 54, 13)"],
      ["青绿", "teal", "rgb(20, 100, 94)"],
      ["朴素", "monochrome", "rgb(23, 23, 23)"],
    ]) {
      await page.getByText(label, { exact: true }).click();
      await page.getByRole("radio", { name: label, exact: true, checked: true }).waitFor();
      await page.waitForFunction(({ accent, background }) => {
        const active = document.querySelector("aside nav .bg-blue-600");
        return document.documentElement.dataset.accent === accent &&
          active && getComputedStyle(active).backgroundColor === background;
      }, { accent, background });
      await page.getByRole("button", { name: "远程连接", exact: true }).click();
      const icon = page.locator('button[aria-expanded] svg.lucide-server').first();
      assert.equal(await icon.evaluate(el => getComputedStyle(el).color), background);
      await settings.click();
    }

    await page.reload();
    await settings.click();
    await page.getByRole("radio", { name: "朴素", exact: true, checked: true }).waitFor();
    assert.equal(await page.getByRole("radio", { name: "跟随系统", exact: true }).isChecked(), true);
    await page.emulateMedia({ colorScheme: "dark" });
    await page.waitForFunction(() => {
      const active = document.querySelector("aside nav [aria-current='page']");
      return document.documentElement.classList.contains("dark") &&
        active && getComputedStyle(active).backgroundColor === "rgb(82, 82, 82)";
    });
    await page.getByText("深色", { exact: true }).click();
    await page.waitForFunction(() => document.documentElement.classList.contains("dark"));
    await page.emulateMedia({ colorScheme: "dark" });
    await page.emulateMedia({ colorScheme: "light" });
    assert.equal(await page.locator("html").evaluate((root) => root.classList.contains("dark")), true);
    assert.equal(await page.getByRole("radio", { name: "朴素", exact: true }).isChecked(), true);
    assert.deepEqual(errors, []);
  }));

test("local profiles work without SSH, support copying and protect the active profile", () =>
  withPage(async (page,errors)=>{
    const button = name => page.getByRole("button", { name, exact: true });
    await button("设置").click();
    const current=button("当前配置");
    assert.equal(await current.textContent(),"默认配置");
    await current.click();
    await button("新建本地配置").waitFor();
    assert.equal(await button("上传当前配置到云端").count(), 0);
    assert.equal(await button("从云端添加配置").count(), 0);
    await button("新建本地配置").click();
    await page.getByLabel("配置名称",{exact:true}).fill("临时");
    await button("创建并切换").click();
    await page.getByTitle("临时",{exact:true}).waitFor();
    await current.click();
    await button("管理配置").click();
    assert.ok(await button("删除本地配置 临时").isDisabled());
    await button("重命名 临时").click();
    await page.getByLabel("配置名称",{exact:true}).fill("外出");
    await button("保存").click();
    await button("复制 外出").click();
    assert.equal(await page.getByLabel("配置来源").inputValue(),"外出");
    await button("创建并切换").click();
    await page.getByTitle("外出 副本",{exact:true}).waitFor();
    await current.click();
    await button("管理配置").click();
    await button("删除本地配置 外出").click();
    await button("删除本地配置").click();
    await button("复制 外出 副本").waitFor();
    assert.equal(await button("复制 外出").count(),0);
    assert.equal(await page.evaluate(()=>window.fixture.requests.some(x=>["cloud_names","profile_link","cloud_sync"].includes(x.command))),false);
    assert.deepEqual(errors,[]);
  }, {connectLocal:false}));

test("cloud sync requires setup, locks the target and restores a shared version", () =>
  withPage(async (page, errors) => {
    await page.setViewportSize({ width: 980, height: 640 });
    const button = name => page.getByRole("button", { name, exact: true });
    await button("设置").click();
    const toggle = page.getByRole("switch", { name: "云同步" });
    assert.ok(await toggle.isDisabled());
    await button("配置").click();
    const dialog = page.getByRole("dialog");
    assert.ok(await button("保存配置").isDisabled());
    await dialog.locator("button[aria-expanded]").click();
    await button("Remote ready 127.0.0.1").click();
    assert.equal(await dialog.locator("svg.lucide-server").first().evaluate(el => getComputedStyle(el).color), "rgb(37, 99, 235)");
    await button("保存配置").click();
    await dialog.waitFor({state:"hidden"});
    const current=button("当前配置");
    assert.ok(await toggle.isDisabled());
    await current.click();
    await button("从云端添加配置").waitFor();
    await button("上传当前配置到云端").click();
    await page.getByLabel("云端名称").fill("我的配置");
    await button("上传并关联").click();
    await dialog.waitFor({state:"hidden"});
    assert.equal(await current.locator("svg.lucide-cloud").count(),1);
    await current.click();
    assert.equal(await button("上传当前配置到云端").count(),0);
    await button("从云端添加配置").click();
    await dialog.getByRole("checkbox", { name: "个人配置" }).check();
    await dialog.getByRole("checkbox", { name: "公司配置" }).check();
    await button("添加 (2)").click();
    await dialog.waitFor({state:"hidden"});
    assert.ok(!await toggle.isChecked());
    await page.evaluate(() => { window.fixture.cloud.error = "Offline"; });
    await toggle.press("Space");
    await dialog.getByRole("alert").getByText("Offline").waitFor();
    assert.ok(!await toggle.isChecked());
    await page.evaluate(() => { window.fixture.cloud.error = ""; });
    await button("重试").click();
    await dialog.getByText("将同步版本 #3").waitFor();
    await dialog.getByText("将同步版本 #4").waitFor();
    await dialog.getByText("将同步版本 #1").waitFor();
    await button("取消").click();
    assert.ok(!await toggle.isChecked());
    await toggle.press("Space");
    await button("确认开启").click();
    await dialog.waitFor({state:"hidden"});
    assert.equal(await current.textContent(), "默认配置");
    const calls = () => page.evaluate(() => window.fixture.requests.filter(x => x.command === "cloud_sync").length);
    const before = await calls();
    await page.evaluate(() => { window.fixture.cloud.error = "Offline"; });
    async function switchTo(name) {
      await current.click();
      await button(name).click();
      await page.waitForFunction(value => window.fixture.cloud.active === value, name);
      await page.getByTitle(name,{exact:true}).waitFor();
    }
    await switchTo("公司配置");
    await switchTo("默认配置");
    await switchTo("个人配置");
    assert.equal(await calls(), before);
    await page.evaluate(() => { window.fixture.cloud.error = ""; });
    await button("管理").click();
    assert.equal(await dialog.getByRole("textbox").count(), 0);
    assert.equal(await dialog.getByText(/上传本机配置|拉取远程配置/).count(), 0);
    await button("回退").first().click();
    await button("确认").click();
    await page.getByText("已回退并发布为最新版。").waitFor();
    const restore = await page.evaluate(() => window.fixture.requests.find(x => x.request?.action === "rollback"));
    assert.equal(restore.request.version, 2);
    assert.equal(restore.request.head, 3);
    await dialog.getByRole("button", { name: "关闭" }).last().click();
    await page.evaluate(() => { window.fixture.cloud.error = "Offline"; });
    await button("云同步暂不可用").waitFor();
    assert.equal(await page.getByText("Offline").count(), 0);
    assert.equal(await dialog.count(), 0);
    await toggle.press("Space");
    await switchTo("公司配置");
    assert.equal(await current.locator("svg.lucide-cloud").count(),1);
    await current.click();
    await button("管理配置").click();
    await button("解除云端关联 公司配置").click();
    await button("解除云端关联").click();
    await button("复制 公司配置").waitFor();
    await button("关闭").click();
    assert.equal(await current.locator("svg.lucide-cloud").count(),0);
    assert.deepEqual(errors, []);
  }, { connectLocal: false }));

test("launch at login is opt-in and the settings page reloads its state", () =>
  withPage(async (page) => {
    const settings = page.getByRole("button", { name: "设置", exact: true });
    await settings.click();
    const startup = page.getByRole("switch", { name: "开机自启", exact: true });
    await page.waitForFunction(() => !document.querySelector('[aria-label="开机自启"]')?.disabled);
    assert.equal(await startup.isChecked(), false);
    await startup.press("Space");
    await page.waitForFunction(() => document.querySelector('[aria-label="开机自启"]')?.checked);
    await page.getByRole("button", { name: "远程连接", exact: true }).click();
    await settings.click();
    await page.waitForFunction(() => document.querySelector('[aria-label="开机自启"]')?.checked);
    await startup.press("Space");
    await page.waitForFunction(() => !document.querySelector('[aria-label="开机自启"]')?.checked);
    const changes = await page.evaluate(() => window.fixture.requests.filter((entry) => entry.command === "set_launch_at_login").map((entry) => entry.enabled));
    assert.deepEqual(changes, [true, false]);
  }));

test("long-press reorders hosts in both pages and automatic mode hides the handles", () =>
  withPage(async (page, errors) => {
    const remote = page.getByRole("button", { name: "远程连接", exact: true });
    await remote.click();
    const handles = page.getByRole("button", { name: /^调整 Remote/ });
    assert.equal(await handles.first().evaluate((handle) => handle.previousElementSibling?.getAttribute("aria-label")), "置顶");
    const ready = await handles.nth(0).boundingBox();
    const password = await handles.nth(2).boundingBox();
    assert.ok(ready && password);
    await page.mouse.move(ready.x + ready.width / 2, ready.y + ready.height / 2);
    await page.mouse.down();
    await page.waitForFunction(() => document.querySelector('[aria-label="调整 Remote ready 的顺序"]')?.getAttribute("aria-pressed") === "true");
    await page.mouse.move(password.x + password.width / 2, password.y + password.height / 2, { steps: 8 });
    await page.mouse.up();
    await page.waitForFunction(() => document.querySelector('button[aria-label^="调整 Remote"]')?.getAttribute("aria-label") === "调整 Remote refused 的顺序");
    assert.deepEqual(await handles.evaluateAll((buttons) => buttons.map((button) => button.getAttribute("aria-label"))), [
      "调整 Remote refused 的顺序", "调整 Remote password 的顺序", "调整 Remote ready 的顺序", "调整 Remote slow 的顺序",
    ]);
    // dnd-kit briefly suppresses document clicks after pointer release.
    await page.waitForTimeout(100);
    await page.getByRole("button", { name: "端口转发", exact: true }).click();
    await page.getByRole("heading", { name: "端口转发管理", exact: true }).waitFor();
    assert.equal(await handles.first().getAttribute("aria-label"), "调整 Remote refused 的顺序");
    assert.equal(await handles.first().evaluate((handle) => handle.previousElementSibling?.getAttribute("aria-label")), "置顶");

    const settings = page.getByRole("button", { name: "设置", exact: true });
    await settings.click();
    const autoSort = page.getByRole("switch", { name: "自动排序主机", exact: true });
    assert.equal(await autoSort.isChecked(), false);
    await autoSort.press("Space");
    await page.waitForFunction(() => document.querySelector('[aria-label="自动排序主机"]')?.checked);
    await remote.click();
    assert.equal(await handles.count(), 0);
    await settings.click();
    await autoSort.press("Space");
    await page.waitForFunction(() => !document.querySelector('[aria-label="自动排序主机"]')?.checked);
    await remote.click();
    assert.equal(await handles.first().getAttribute("aria-label"), "调整 Remote refused 的顺序");
    assert.deepEqual(errors, []);
  }));
test("the single-column preference survives a restart on both host pages", () =>
  withPage(async (page, errors) => {
    const nav = (name) => page.getByRole("navigation").getByRole("button", { name, exact: true }).click();
    const columns = page.getByRole("switch", { name: "双栏主机列表", exact: true });
    await nav("设置");
    assert.ok(await columns.isChecked());
    await columns.press("Space");
    await page.waitForFunction(() => document.querySelector('[aria-label="双栏主机列表"]').checked === false);
    await page.reload();
    await nav("设置");
    assert.equal(await columns.isChecked(), false);
    for (const name of ["远程连接", "端口转发"]) {
      await nav(name);
      const first = await page.getByRole("button", { name: /^Remote ready test@/ }).boundingBox();
      const next = await page.getByRole("button", { name: /^Remote refused test@/ }).boundingBox();
      assert.ok(first.x === next.x && first.y + first.height < next.y);
    }
    assert.deepEqual(errors, []);
  }, { connectLocal: false }));

test("paired host details align by default and stay usable with long paths and many rules", () =>
  withPage(async (page, errors) => {
    await page.setViewportSize({ width: 1120, height: 940 });
    const path = "/srv/" + "long-directory/".repeat(25) + "assets/";
    await page.evaluate((path) => {
      const { history, hosts } = window.fixture;
      for (const [index, host] of hosts.slice(0, 2).entries()) {
        const count = index === 0 ? 9 : 1;
        history[host.id] = Array.from({ length: count }, (_, n) => ({
          id: `${host.id}-${n}`,
          hostId: host.id,
          kind: "vscode",
          label: n === 0 && index === 0 ? path : `/home/test/${n}`,
          uri: "",
          detail: "",
          openedAt: count - n,
        }));
        host.forwards = Array.from({ length: count }, (_, n) => ({
          id: `${host.id}-${n}`,
          name: n === 0 && index === 0 ? "long-forward-".repeat(40) : `Rule ${n + 1}`,
          mode: "local",
          status: "running",
          bindDisplay: `127.0.0.1:${8000 + n}`,
          targetDisplay: "127.0.0.1:80",
        }));
      }
    }, path);
    const nav = (name) => page.getByRole("navigation").getByRole("button", { name, exact: true }).click();

    const left = page.getByRole("region", { name: "Remote ready", exact: true });
    const right = page.getByRole("region", { name: "Remote refused", exact: true });
    const expandPair = async (name) => {
      await nav(name);
      const leftHost = page.getByRole("button", { name: /^Remote ready test@/ });
      const rightHost = page.getByRole("button", { name: /^Remote refused test@/ });
      async function assertJoined(button, other, panel, edge) {
        const header = button.locator("xpath=../..");
        const neighbor = other.locator("xpath=../..");
        const [target, rest, details] = await Promise.all([header.boundingBox(), neighbor.boundingBox(), panel.boundingBox()]);
        assert.equal(await header.getAttribute("data-join-edge"), edge);
        assert.equal(await neighbor.getAttribute("data-join-edge"), null);
        assert.equal(details.x, Math.min(target.x, rest.x));
        assert.ok(Math.abs(details.x + details.width - Math.max(target.x + target.width, rest.x + rest.width)) < 1);
        assert.ok(Math.abs(details.y - (rest.y + rest.height) - 12) < 1, "the closed card keeps its gap");
        assert.equal(await header.evaluate((card) => getComputedStyle(card, "::before").height), "13px");
        assert.ok(await neighbor.evaluate((card) => {
          const style = getComputedStyle(card);
          return parseFloat(style.borderBottomRightRadius) > 0 && parseFloat(style.borderBottomWidth) > 0;
        }));
        assert.equal(await panel.getByRole("heading", { name: /Remote (ready|refused)/ }).count(), 0);
      }
      await leftHost.click();
      await assertJoined(leftHost, rightHost, left, "left");
      await leftHost.click();
      await rightHost.click();
      await assertJoined(rightHost, leftHost, right, "right");
      await leftHost.click();
    };
    const assertEqualPanels = async () => {
      const [a, b] = await Promise.all([left.boundingBox(), right.boundingBox()]);
      assert.ok(a && b && a.x + a.width < b.x, "details are side by side");
      assert.equal(a.height, b.height);
    };
    await expandPair("远程连接");
    await right.getByText("/home/test/0", { exact: true }).waitFor();
    const history = left.getByTitle(path, { exact: true });
    assert.ok(await history.evaluate((entry) => {
      const [prefix, suffix] = entry.children;
      return prefix.scrollWidth > prefix.clientWidth && suffix.scrollWidth <= suffix.clientWidth && suffix.textContent === "/assets/";
    }));
    await history.locator("xpath=ancestor::button[1]/..").getByRole("button", { name: "填入下方目录框（可继续编辑）" }).click();
    assert.equal(await left.getByRole("textbox", { name: "打开远程目录" }).inputValue(), path);
    await assertEqualPanels();
    assert.ok(await left.getByRole("button", { name: "VS Code", exact: true }).evaluate((button) => {
      const box = button.getBoundingClientRect();
      const panel = button.closest("section").getBoundingClientRect();
      return panel.right - box.right <= 22 && box.right < panel.right;
    }));
    const leftMore = left.getByRole("button", { name: "更多操作" });
    const rightMore = right.getByRole("button", { name: "更多操作" });
    await leftMore.click();
    await left.getByRole("button", { name: "检查 SSH 指纹" }).waitFor();
    await rightMore.click();
    await right.getByRole("button", { name: "检查 SSH 指纹" }).waitFor();
    assert.equal(await leftMore.getAttribute("aria-expanded"), "false");
    await rightMore.press("Escape");

    await expandPair("端口转发");
    await right.getByText("Rule 1", { exact: true }).waitFor();
    await assertEqualPanels();
    const rules = left.locator(".forward-rules");
    assert.ok(await rules.evaluate((list) => list.clientHeight === 336 && list.scrollHeight > list.clientHeight && list.scrollWidth === list.clientWidth));
    assert.ok(await rules.locator(".forward-rule-actions").first().evaluate((group) => {
      const { left, right, top } = group.getBoundingClientRect();
      const buttons = [...group.children].map((button) => button.getBoundingClientRect());
      return buttons.length === 5 && buttons.every((button) => button.top === top && button.height === 32) &&
        buttons[0].left === left && Math.abs(buttons.at(-1).right - right) < 1;
    }));
    await rules.getByText("Rule 9", { exact: true }).scrollIntoViewIfNeeded();
    assert.ok(await rules.evaluate((list) => list.scrollTop > 0));
    assert.deepEqual(errors, []);
  }, { connectLocal: false }));

test("the host menu checks SSH fingerprints independently of launching remote sessions", () =>
  withPage(async (page, errors) => {
    await page.evaluate(() => {
      window.fixture.pendingHostFingerprint = {
        hostId: "ready",
        endpoint: "[jump.example.test]:2222",
        fingerprint: "SHA256:example-confirmed-fingerprint",
        unavailable: true,
      };
    });
    await page.getByRole("navigation").getByRole("button", { name: "远程连接", exact: true }).click();
    await page.getByRole("button", { name: /^Remote ready test@/ }).click();
    const launch = page.getByRole("button", { name: "终端", exact: true });
    const more = page.getByRole("button", { name: "更多操作" });
    const check = page.getByRole("button", { name: "检查 SSH 指纹" });
    const trust = page.getByRole("button", { name: "信任新密钥并继续检查" });
    const close = page.getByRole("button", { name: "关闭", exact: true });
    assert.equal(await check.count(), 0);
    await launch.click();
    await page.getByRole("button", { name: "VS Code", exact: true }).click();
    await page.waitForFunction(() => window.fixture.requests.some((entry) => entry.command === "vscode_open_path"));
    assert.equal(await page.evaluate(() => window.fixture.requests.filter((entry) => entry.command === "get_host_fingerprint").length), 0);

    await more.press("Enter");
    await more.press("Tab");
    assert.ok(await check.evaluate((item) => item === document.activeElement));
    await check.press("Escape");
    assert.equal(await more.getAttribute("aria-expanded"), "false");
    assert.ok(await more.evaluate((item) => item === document.activeElement));
    await more.click();
    await check.click();
    await page.getByText("Fingerprint unavailable", { exact: true }).waitFor();
    assert.equal(await trust.count(), 0);
    await close.click();
    await page.evaluate(() => { window.fixture.pendingHostFingerprint.unavailable = false; });
    await more.click();
    await check.click();
    await page.getByText("[jump.example.test]:2222", { exact: true }).waitFor();
    await page.getByText("SHA256:example-confirmed-fingerprint", { exact: true }).waitFor();
    await trust.click();
    await page.getByText(/这条 SSH 路线上的主机指纹均已通过验证/).waitFor();
    assert.equal(await page.evaluate(() => window.fixture.requests.filter((entry) => entry.command === "open_terminal").length), 1);
    assert.deepEqual(await page.evaluate(() => window.fixture.requests.filter((entry) => entry.command === "trust_host_fingerprint")), [{
      command: "trust_host_fingerprint",
      hostId: "ready",
      confirmed: { endpoint: "[jump.example.test]:2222", fingerprint: "SHA256:example-confirmed-fingerprint" },
    }]);
    assert.deepEqual(errors, []);
  }, { connectLocal: false }));

test("the guide follows the same task order in both languages and adapts to the window", () =>
  withPage(async (page) => {
    await page.setViewportSize({ width: 1440, height: 800 });
    await page.getByRole("button", { name: "使用说明", exact: true }).click();
    const headings = page.locator("main > div > section").locator("h1:visible, h2:visible");
    const chineseOrder = [
      "使用说明",
      "快速开始",
      "主机配置与认证",
      "远程连接",
      "文件传输",
      "端口转发",
      "主页、日志与排错",
      "配置与云同步",
      "设置与更新",
    ];
    await headings.first().waitFor();
    assert.deepEqual(await headings.allTextContents(), chineseOrder);
    await page.getByRole("heading", {name:"在另一台电脑添加配置"}).waitFor();
    await page.getByText(/每套配置最多保留 5 份备份/).waitFor();
    const cards = chineseOrder.slice(2).map(
      (name) => page.getByRole("heading", { name, exact: true }).locator("xpath=../.."),
    );
    const cardBoxes = () => Promise.all(cards.map((card) => card.boundingBox()));
    const wide = await cardBoxes();
    assert.ok(wide.every(Boolean));
    assert.ok(wide[0].x < wide[1].x, "host setup and remote usage are side by side");
    assert.ok(wide[2].width > wide[0].width, "the file transfer module spans the page");
    for (const card of cards) {
      const bottomSpace = await card.evaluate((element) =>
        element.getBoundingClientRect().bottom - element.lastElementChild.getBoundingClientRect().bottom,
      );
      assert.ok(bottomSpace <= 22, `card should end below its content, got ${bottomSpace}px of space`);
    }

    await page.setViewportSize({ width: 980, height: 640 });
    const narrow = await cardBoxes();
    assert.ok(narrow.every(Boolean));
    assert.equal(new Set(narrow.map((box) => box.x)).size, 1);
    assert.ok(narrow.every((box, index) => index === 0 || box.y >= narrow[index - 1].y + narrow[index - 1].height));

    await page.getByRole("button", { name: "设置", exact: true }).click();
    await page.locator("select").filter({ has: page.locator('option[value="en-US"]') }).selectOption("en-US");
    const remoteLabel = page.getByRole("navigation").getByRole("button", { name: "Remote Connections", exact: true }).locator("span");
    assert.ok(await remoteLabel.evaluate((label) => label.scrollWidth <= label.clientWidth));
    await page.getByRole("button", { name: "Guide", exact: true }).click();
    await headings.first().waitFor();
    assert.deepEqual(await headings.allTextContents(), [
      "Guide",
      "Quick start",
      "Hosts and authentication",
      "Remote Connections",
      "File Transfer",
      "Port Forwarding",
      "Home, logs, and troubleshooting",
      "Profiles and cloud sync",
      "Settings and updates",
    ]);
    await page.getByRole("heading", {name:"Manage local profiles"}).waitFor();
    await page.getByText(/Each profile keeps up to five backups/).waitFor();
    const example = page.getByRole("heading", { name: "Local forwarding example for a remote website" }).locator("..");
    assert.deepEqual(await example.locator("dt").allTextContents(), [
      "Mode", "Local Address", "Local Port", "Remote Address", "Remote Port",
    ]);
    assert.deepEqual(await example.locator("dd").allTextContents(), [
      "local", "127.0.0.1", "18000", "127.0.0.1", "8000",
    ]);
  }));

async function rapidScroll(page) {
  await page
    .locator('main > div > section div[tabindex="0"]')
    .first()
    .evaluate((element) => {
      // Two events in one frame make React defer a functional state updater.
      for (const top of [1500, 1600]) {
        element.scrollTop = top;
        element.dispatchEvent(new Event("scroll", { bubbles: true }));
      }
    });
}

async function openLongRemotePage(page) {
  // At this width the default host grid stacks all four cards vertically.
  await page.setViewportSize({ width: 980, height: page.viewportSize().height });
  await page.getByRole("button", { name: "远程连接", exact: true }).click();
  for (const id of ["ready", "refused", "password", "slow"]) {
    await page
      .getByRole("button", { name: new RegExp(`^Remote ${id} test@`) })
      .click();
  }
  const scroller = page.locator("main > div > section");
  assert.ok(
    await scroller.evaluate((el) => el.scrollHeight > el.clientHeight * 1.5),
  );
  return scroller;
}

async function assertInViewport(page, locator) {
  const rect = await locator.boundingBox();
  assert.ok(rect, "dialog content is rendered");
  const viewport = page.viewportSize();
  assert.ok(
    rect.x >= 0 &&
      rect.y >= 0 &&
      rect.x + rect.width <= viewport.width + 1 &&
      rect.y + rect.height <= viewport.height + 1,
    `content must fit in viewport: ${JSON.stringify(rect)} / ${JSON.stringify(viewport)}`,
  );
  return rect;
}

test("directory modal stays centered in the window on a long scrolled page", () =>
  withPage(async (page, errors) => {
    const scroller = await openLongRemotePage(page);
    await page
      .getByRole("button", { name: "选择目录", exact: true })
      .last()
      .click();
    const confirm = page
      .getByRole("dialog", { name: /选择目录/ })
      .getByRole("button", {
        name: "VS Code",
        exact: true,
      });
    await confirm.waitFor();
    assert.ok(
      await scroller.evaluate((el) => el.scrollTop > 0),
      "underlying page is scrolled",
    );
    const dialog = page.getByRole("dialog", { name: /选择目录/ });
    for (const height of [800, 640]) {
      await page.setViewportSize({ width: 1280, height });
      const rect = await assertInViewport(page, dialog);
      assert.ok(
        Math.abs(rect.y + rect.height / 2 - height / 2) < 2,
        "dialog is vertically centered in the window",
      );
      await assertInViewport(page, confirm);
    }
    await page
      .getByRole("button", { name: "手动输入路径", exact: true })
      .click();
    await assertInViewport(page, confirm);
    await scroller.evaluate((el) => {
      el.scrollTop = 0;
    });
    await assertInViewport(page, dialog);
    await page.getByRole("button", { name: "取消", exact: true }).click();
    assert.deepEqual(errors, []);
  }));

test("long forms and stacked password dialogs fit a small window in dark mode", () =>
  withPage(async (page, errors) => {
    await page.setViewportSize({ width: 1280, height: 640 });
    await openLongRemotePage(page);
    await page.evaluate(() => document.documentElement.classList.add("dark"));
    await page.getByRole("button", { name: "更多操作", exact: true }).last().click();
    await page
      .getByRole("button", { name: "编辑主机", exact: true })
      .last()
      .click();
    const form = page.locator("[data-modal-overlay] > *").last();
    const rect = await assertInViewport(page, form);
    assert.ok(Math.abs(rect.y + rect.height / 2 - 320) < 2);
    assert.equal(
      await form.evaluate((el) => getComputedStyle(el).backgroundColor),
      "rgb(2, 6, 23)",
    );
    const save = page.getByRole("button", { name: "保存", exact: true });
    await save.scrollIntoViewIfNeeded();
    await assertInViewport(page, save);
    await page.getByRole("button", { name: "取消", exact: true }).click();

    const passwordHost = page.getByRole("region", { name: "Remote password", exact: true });
    await passwordHost
      .getByRole("button", { name: "选择目录", exact: true })
      .click();
    const input = page.locator('input[type="password"]');
    await input.waitFor();
    await assertInViewport(page, input);
    assert.equal(await page.locator("[data-modal-overlay]").count(), 2);
    const passwordDialog = page.locator("[data-modal-overlay] > *").last();
    const passwordRect = await assertInViewport(page, passwordDialog);
    assert.ok(Math.abs(passwordRect.y + passwordRect.height / 2 - 320) < 2);
    await page.getByRole("button", { name: "取消", exact: true }).click();
    await page
      .locator("[data-modal-overlay]")
      .getByRole("button", { name: "关闭", exact: true })
      .click();
    assert.deepEqual(errors, []);
  }));

test("scrolling then switching hosts keeps the page mounted", () =>
  withPage(async (page, errors) => {
    await rapidScroll(page);
    await chooseHost(page, "ready");
    await page.getByTitle("/srv/ready", { exact: true }).waitFor();
    await rapidScroll(page);
    await chooseHost(page, "");
    await page.getByTitle("C:\\Regression", { exact: true }).first().waitFor();
    assert.deepEqual(errors, []);
  }));

test("connection failures stay inside the pane and allow changing host", () =>
  withPage(async (page, errors) => {
    await chooseHost(page, "refused");
    await page.getByText("Connection refused", { exact: true }).waitFor();
    await page.getByRole("button", { name: "重试", exact: true }).click();
    await page.waitForFunction(() => window.fixture.requests.filter(
      (request) => request.command === "open_file_session" && request.hostId === "refused",
    ).length === 2);
    await page.getByText("Connection refused", { exact: true }).waitFor();
    await chooseHost(page, "ready");
    await page.getByTitle("/srv/ready", { exact: true }).waitFor();
    assert.deepEqual(errors, []);
  }));

test("file transfer remembers the selected host without reconnecting on startup", () =>
  withPage(async (page, errors) => {
    await chooseHost(page, "ready");
    await page.getByTitle("/srv/ready", { exact: true }).waitFor();
    await page.reload();
    await page.getByRole("button", { name: "文件传输", exact: true }).click();
    await page.getByRole("button", { name: "Remote ready test@127.0.0.1:1", exact: true }).waitFor();
    assert.equal(await page.getByTitle("未连接", { exact: true }).count(), 2);
    assert.equal(await page.getByText("选择主机并连接，开始浏览文件。", { exact: true }).count(), 0);
    assert.equal(await page.evaluate(() => window.fixture.requests.some(
      (request) => request.command === "open_file_session",
    )), false);
    await page.getByRole("button", { name: "连接", exact: true }).first().click();
    await page.getByTitle("/srv/ready", { exact: true }).waitFor();
    assert.deepEqual(errors, []);
  }, { connectLocal: false }));

test("password login failure shows a usable dialog", () =>
  withPage(async (page, errors) => {
    await chooseHost(page, "password");
    await page.locator('input[type="password"]').waitFor();
    await page.getByRole("button", { name: "取消", exact: true }).click();
    await chooseHost(page, "");
    await page.getByTitle("C:\\Regression", { exact: true }).first().waitFor();
    assert.deepEqual(errors, []);
  }));

test("remote folder picker launches Terminal and VS Code at the selected directory", () =>
  withPage(async (page, errors) => {
    await openLongRemotePage(page);
    const host = page.getByRole("region", { name: "Remote ready", exact: true });
    for (const [button, command] of [
      ["终端", "open_terminal"],
      ["VS Code", "vscode_open_path"],
    ]) {
      await host.getByRole("button", { name: "选择目录", exact: true }).click();
      const dialog = page.getByRole("dialog", { name: /选择目录/ });
      await dialog
        .getByRole("button", { name: "手动输入路径", exact: true })
        .click();
      await dialog
        .getByRole("textbox", { name: "输入路径，按 Enter 跳转", exact: true })
        .fill("/srv/ready/Projects");
      await dialog.getByRole("button", { name: "定位", exact: true }).click();
      await page.waitForFunction(() =>
        window.fixture.requests.some(
          (r) => r.command === "list_files" && r.path === "/srv/ready/Projects",
        ),
      );
      assert.equal(
        await dialog
          .getByRole("button", { name: "使用此目录", exact: true })
          .count(),
        0,
      );
      await dialog.getByRole("button", { name: button, exact: true }).click();
      await page.waitForFunction(
        (cmd) =>
          window.fixture.requests.some(
            (r) =>
              r.command === cmd &&
              r.path === "/srv/ready/Projects" &&
              r.hostId === "ready",
          ),
        command,
      );
      if (command === "open_terminal") {
        await host.getByText("/srv/ready/Projects", { exact: true }).waitFor();
      }
      assert.equal(
        await page.getByRole("dialog", { name: /选择目录/ }).count(),
        0,
      );
    }
    assert.deepEqual(errors, []);
  }));

test("file authentication supports one-time password and key upload with retry", () =>
  withPage(async (page, errors) => {
    await chooseHost(page, "ready");
    await page.getByTitle("/srv/ready", { exact: true }).waitFor();
    await page
      .getByRole("button", { name: "连接认证", exact: true })
      .first()
      .click();
    await page
      .getByRole("button", { name: "上传密钥并连接", exact: true })
      .click();
    await page
      .getByRole("dialog", { name: "连接认证", exact: true })
      .waitFor({ state: "hidden" });
    assert.deepEqual(
      await page.evaluate(() => window.fixture.uploaded),
      [],
      "working passwordless access skips upload without asking for a password",
    );
    await chooseHost(page, "password");
    const auth = page.getByRole("dialog", { name: "连接认证", exact: true });
    await auth
      .getByRole("button", { name: "使用密码连接", exact: true })
      .waitFor();
    await auth.locator('input[type="password"]').fill("correct");
    await auth
      .getByRole("button", { name: "使用密码连接", exact: true })
      .click();
    await page.getByTitle("/srv/password", { exact: true }).waitFor();
    await page
      .getByRole("button", { name: "连接认证", exact: true })
      .first()
      .click();
    await auth.locator('input[type="password"]').fill("wrong");
    await auth
      .getByRole("button", { name: "上传密钥并连接", exact: true })
      .click();
    await auth.getByRole("alert").waitFor();
    assert.equal(await auth.locator('input[type="password"]').inputValue(), "");
    await auth.locator('input[type="password"]').fill("correct");
    await auth
      .getByRole("button", { name: "上传密钥并连接", exact: true })
      .click();
    await auth.waitFor({ state: "hidden" });
    await page.getByTitle("/srv/password", { exact: true }).waitFor();
    const last = await page.evaluate(() =>
      window.fixture.requests
        .filter(
          (r) => r.command === "open_file_session" && r.hostId === "password",
        )
        .at(-1),
    );
    assert.equal(
      last.password,
      null,
      "reconnect after upload must use key authentication",
    );
    assert.deepEqual(errors, []);
  }));

test("direct access setup prompts for the correct recipient and allows retry", () =>
  withPage(async (page, errors) => {
    await chooseHost(page, "ready");
    await page.getByTitle("/srv/ready", { exact: true }).waitFor();
    await page.locator("button[aria-expanded]").nth(1).click();
    await page
      .getByRole("button", { name: "Remote slow 127.0.0.1", exact: true })
      .click();
    await page.getByTitle("/srv/slow", { exact: true }).waitFor();
    await page.getByTitle("/srv/ready/file0.txt", { exact: true }).click();
    await page.getByRole("button", { name: "发送到右侧", exact: true }).click();
    await page.getByRole("button", { name: "不经过本机", exact: true }).click();
    await page.evaluate(() => {
      window.fixture.setupNeedsPassword = true;
    });
    await page
      .getByRole("button", { name: "配置直传密钥", exact: true })
      .click();
    await page.locator('input[type="password"]').waitFor();
    assert.ok(
      await page
        .getByRole("button", { name: "加入传输队列", exact: true })
        .isDisabled(),
    );
    await page
      .getByText("配置直传密钥 · Remote slow", { exact: true })
      .waitFor();
    await page.locator('input[type="password"]').fill("correct");
    await page.getByRole("button", { name: "继续", exact: true }).click();
    await page
      .getByRole("button", { name: "直传连接已验证", exact: true })
      .waitFor();
    assert.ok(
      await page
        .getByRole("button", { name: "加入传输队列", exact: true })
        .isEnabled(),
    );
    await page.evaluate(() => {
      window.fixture.setupFailure = "Connection refused";
    });
    await page
      .getByRole("button", { name: "直传连接已验证", exact: true })
      .click();
    await page
      .getByRole("alert")
      .getByText("Connection refused", { exact: true })
      .waitFor();
    assert.equal(await page.locator('input[type="password"]').count(), 0);
    const calls = await page.evaluate(() =>
      window.fixture.requests.filter(
        (r) => r.command === "setup_direct_access",
      ),
    );
    assert.equal(calls.length, 3);
    assert.equal(calls[1].targetPassword, "correct");
    assert.equal(calls[1].sourcePassword, null);
    assert.equal(
      calls[2].targetPassword,
      null,
      "credentials are cleared after setup",
    );
    await page.evaluate(() => {
      window.fixture.setupFailure = "";
      window.fixture.directAlreadyReady = true;
    });
    await page
      .getByRole("button", { name: "配置直传密钥", exact: true })
      .click();
    await page
      .getByRole("button", { name: "已免密，跳过上传", exact: true })
      .waitFor();
    assert.equal(await page.locator('input[type="password"]').count(), 0);
    assert.deepEqual(errors, []);
  }));

test("distribution sets up direct access separately for each recipient", () =>
  withPage(async (page, errors) => {
    await chooseHost(page, "ready");
    await page.getByTitle("/srv/ready", { exact: true }).waitFor();
    await page.getByRole("button", { name: "分发模式", exact: true }).click();
    await page.getByRole("button", { name: /^选择接收主机/ }).click();
    for (const id of ["slow", "password"]) {
      await page
        .getByRole("checkbox", { name: `Remote ${id}`, exact: true })
        .check();
    }
    await page.locator('input[type="password"]').waitFor();
    await page.locator('input[type="password"]').fill("correct");
    await page
      .getByRole("button", { name: "使用密码连接", exact: true })
      .click();
    await page.getByTitle("/srv/password", { exact: true }).waitFor();
    await page
      .getByRole("button", { name: "Remote slow /srv/slow", exact: true })
      .waitFor();
    await page.getByRole("button", { name: "关闭", exact: true }).click();
    await page.getByTitle("/srv/ready/file0.txt", { exact: true }).click();
    await page.getByRole("button", { name: "开始分发", exact: true }).click();
    await page.getByRole("button", { name: "不经过本机", exact: true }).click();
    for (let index = 0; index < 2; index++) {
      await page
        .getByRole("button", { name: "配置直传密钥", exact: true })
        .first()
        .click();
      await page.waitForFunction(
        (count) =>
          window.fixture.requests.filter(
            (r) => r.command === "setup_direct_access",
          ).length === count,
        index + 1,
      );
      await page.waitForFunction(
        (count) =>
          [...document.querySelectorAll("button")].filter((b) =>
            b.textContent.includes("直传连接已验证"),
          ).length === count,
        index + 1,
      );
    }
    const calls = await page.evaluate(() =>
      window.fixture.requests.filter(
        (r) => r.command === "setup_direct_access",
      ),
    );
    assert.ok(calls[0].targetSession.startsWith("slow-"));
    assert.ok(calls[1].targetSession.startsWith("password-"));
    assert.equal(calls[0].sourceSession, calls[1].sourceSession);
    assert.deepEqual(errors, []);
  }));

test("a late connection cannot replace the newly chosen host", () =>
  withPage(async (page, errors) => {
    await chooseHost(page, "slow");
    await chooseHost(page, "ready");
    await page.getByTitle("/srv/ready", { exact: true }).waitFor();
    await page.waitForFunction(() =>
      window.fixture.closed.some((id) => id.startsWith("slow-")),
    );
    assert.equal(
      await page.getByTitle("/srv/ready", { exact: true }).count(),
      1,
    );
    assert.deepEqual(errors, []);
  }));

test("both file panes put navigation above the list and filtering below it", () =>
  withPage(async (page) => {
    await chooseHost(page, "ready");
    await page.getByTitle("/srv/ready", { exact: true }).waitFor();
    const filters = page.getByRole("textbox", { name: "筛选当前目录", exact: true });
    assert.equal(await filters.count(), 2);
    for (const [index, path] of ["/srv/ready", "C:\\Regression"].entries()) {
      const filter = filters.nth(index);
      const pane = filter.locator("xpath=../..");
      const controls = [
        pane.getByTitle(path, { exact: true }),
        pane.getByTitle("后退", { exact: true }),
        pane.getByRole("checkbox", { name: "全选当前目录", exact: true }),
        pane.locator('div[tabindex="0"]'),
        filter,
        pane.getByRole("button", { name: index === 0 ? "发送到右侧" : "发送到左侧", exact: true }),
      ];
      let bottom = 0;
      for (const control of controls) {
        const box = await control.boundingBox();
        assert.ok(box && box.y >= bottom, "file pane controls are in the expected vertical order");
        bottom = box.y + box.height;
      }
    }
  }));

test("local and remote panes hide dotfiles by default and can show, select and browse them", () =>
  withPage(async (page, errors) => {
    for (const host of ["", "ready"]) {
      if (host) await chooseHost(page, host);
      const root = host ? "/srv/ready" : "C:\\Regression";
      const separator = host ? "/" : "\\";
      await page.getByTitle(root, { exact: true }).first().waitFor();
      const toggle = page
        .getByRole("button", { name: "显示隐藏文件", exact: true })
        .first();
      const filter = page
        .getByRole("textbox", { name: "筛选当前目录", exact: true })
        .first();
      const pane = filter.locator("xpath=../..");
      assert.equal(await toggle.getAttribute("aria-pressed"), "false");
      await filter.fill(".env");
      const file = pane.getByTitle(`${root}${separator}.env`, { exact: true });
      assert.equal(await file.count(), 0);
      await toggle.click();
      assert.equal(await toggle.getAttribute("aria-pressed"), "true");
      await file.waitFor();
      await file.getByRole("checkbox").check();
      assert.ok(await file.getByRole("checkbox").isChecked());
      await toggle.click();
      await file.waitFor({ state: "hidden" });
      assert.equal(await toggle.getAttribute("aria-pressed"), "false");
      await toggle.click();
      await file.waitFor();
      await filter.fill("");
      await pane
        .getByTitle(`${root}${separator}.config`, { exact: true })
        .dblclick();
      await pane
        .getByTitle(`${root}${separator}.config${separator}.credentials`, {
          exact: true,
        })
        .waitFor();
      assert.equal(await page.getByRole("dialog").count(), 0);
      await toggle.click();
    }
    assert.deepEqual(errors, []);
  }));

test("directory pickers default to hiding dotfolders in the tree and history", () =>
  withPage(async (page, errors) => {
    for (const host of ["", "ready"]) {
      if (host) await chooseHost(page, host);
      const root = host ? "/srv/ready" : "C:\\Regression";
      const separator = host ? "/" : "\\";
      const hiddenPath = `${root}${separator}.config`;
      const hiddenVisit = `${hiddenPath}${separator}Projects`;
      const visibleVisit = `${root}${separator}Projects`;
      await page.evaluate(
        ({ host, hiddenVisit, visibleVisit }) => {
          window.fixture.transferFolders[host] = [hiddenVisit, visibleVisit];
          localStorage.setItem(
            `sshdeck.file.recent.${host || "local"}`,
            JSON.stringify(
              [`${visibleVisit}-only-browsed`].map((path) => ({
                path,
                visitedAt: Date.now(),
              })),
            ),
          );
        },
        { host, hiddenVisit, visibleVisit },
      );
      const open = page
        .getByRole("button", { name: "选择目录", exact: true })
        .first();
      await open.click();
      const dialog = page.getByRole("dialog", { name: /选择目录/ });
      const toggle = dialog.getByRole("button", {
        name: "显示隐藏文件",
        exact: true,
      });
      const folder = dialog.getByTitle(hiddenPath, { exact: true });
      assert.equal(await toggle.getAttribute("aria-pressed"), "false");
      assert.equal(await folder.count(), 0);
      await toggle.click();
      await folder.waitFor();
      await toggle.click();
      await folder.waitFor({ state: "hidden" });
      await dialog.getByRole("tab", { name: "历史目录", exact: true }).click();
      await dialog.getByTitle(visibleVisit, { exact: true }).waitFor();
      assert.equal(await dialog.getByTitle(`${visibleVisit}-only-browsed`, { exact: true }).count(), 0);
      assert.equal(
        await dialog.getByTitle(hiddenVisit, { exact: true }).count(),
        0,
      );
      await toggle.click();
      await dialog.getByTitle(hiddenVisit, { exact: true }).waitFor();
      await dialog.getByRole("button", { name: "取消", exact: true }).click();
      await open.click();
      assert.equal(await toggle.getAttribute("aria-pressed"), "false");
      assert.equal(await folder.count(), 0);
      await dialog.getByRole("button", { name: "取消", exact: true }).click();
      assert.equal(
        await page
          .getByRole("button", { name: "显示隐藏文件", exact: true })
          .first()
          .getAttribute("aria-pressed"),
        "false",
      );
    }
    assert.deepEqual(errors, []);
  }));

test("double-clicking a file only selects it; folders still navigate", () =>
  withPage(async (page, errors) => {
    const before = await page.evaluate(
      () =>
        window.fixture.requests.filter((r) => r.command === "list_files")
          .length,
    );
    await page
      .getByTitle("C:\\Regression\\file0.txt", { exact: true })
      .first()
      .dblclick();
    assert.equal(
      await page.evaluate(
        () =>
          window.fixture.requests.filter((r) => r.command === "list_files")
            .length,
      ),
      before,
    );
    await page
      .getByTitle("C:\\Regression\\Projects", { exact: true })
      .first()
      .dblclick();
    await page
      .getByTitle("C:\\Regression\\Projects", { exact: true })
      .first()
      .waitFor();
    await page.getByText("README.md", { exact: true }).waitFor();
    assert.deepEqual(errors, []);
  }));

test("a rendering failure preserves navigation and the close dialog", () =>
  withPage(async (page) => {
    await page.evaluate(() => {
      window.fixture.breakNextListing = true;
    });
    await page
      .getByRole("button", { name: "刷新", exact: true })
      .first()
      .click();
    await page
      .getByRole("button", { name: "重新打开文件传输", exact: true })
      .waitFor();
    await page.evaluate(() => window.fixture.emit("close-requested", false));
    await page.getByRole("button", { name: "取消", exact: true }).waitFor();
    await page.getByRole("button", { name: "取消", exact: true }).click();
    await page
      .getByRole("button", { name: "重新打开文件传输", exact: true })
      .click();
    await page.getByRole("button", { name: "连接", exact: true }).first().click();
    await page.getByTitle("C:\\Regression", { exact: true }).first().waitFor();
    await page.getByRole("button", { name: "主页", exact: true }).click();
    await page
      .getByRole("heading", { name: "当前连接", exact: true })
      .waitFor();
  }));

test("pinned host forwarding stays on the dashboard and controls only the chosen host", () =>
  withPage(async (page, errors) => {
    await page.setViewportSize({ width: 980, height: 640 });
    await page.evaluate(() => {
      const { hosts, forward } = window.fixture;
      hosts[0].pinned = hosts[3].pinned = true;
      hosts[0].forwards = [forward("Web", "18000", "running")];
      hosts[3].forwards = [forward("API", "18001", "stopped")];
    });
    await page.getByRole("button", { name: "主页", exact: true }).click();
    const shortcut = (name) => page.getByRole("group", { name, exact: true })
      .getByRole("button", { name: "端口转发", exact: true });
    await shortcut("Remote slow").click();
    const dialog = page.getByRole("dialog", { name: /Remote slow/ });
    const action = (name) => dialog.getByRole("button", { name, exact: true });
    await dialog.getByText("API", { exact: true }).waitFor();
    await assertInViewport(page, dialog);
    assert.equal(await dialog.getByText("Web", { exact: true }).count(), 0);
    assert.ok(await action("全部断开").isDisabled());
    await action("连接").click();
    await action("在浏览器打开").click();
    assert.equal(await page.evaluate(() =>
      window.fixture.requests.find((r) => r.command === "open_url")?.url,
    ), "http://127.0.0.1:18001");
    await action("断开").click();
    await dialog.getByText("已停止", { exact: true }).waitFor();
    await action("连接").click();
    await action("全部断开").click();
    await dialog.getByText("已停止", { exact: true }).waitFor();
    await action("关闭").click();
    await dialog.waitFor({ state: "hidden" });
    await page.getByRole("heading", { name: "当前连接", exact: true }).waitFor();
    await page.getByText("Web", { exact: true }).waitFor();
    assert.equal(await page.getByText("API", { exact: true }).count(), 0);

    await shortcut("Remote ready").click();
    const other = page.getByRole("dialog", { name: /Remote ready/ });
    await other.getByText("Web", { exact: true }).waitFor();
    await page.keyboard.press("Escape");
    await other.waitFor({ state: "hidden" });
    assert.deepEqual(errors, []);
  }, { connectLocal: false }));

test("a pinned host's rules return after canceling the editor or authenticating a new forward", () =>
  withPage(async (page, errors) => {
    await page.evaluate(() => { window.fixture.hosts.find((host) => host.id === "password").pinned = true; });
    await page.getByRole("button", { name: "主页", exact: true }).click();
    await page.getByRole("group", { name: "Remote password", exact: true })
      .getByRole("button", { name: "端口转发", exact: true }).click();
    const dialog = page.getByRole("dialog", { name: /Remote password/ });
    const empty = dialog.getByText("该主机下还没有端口转发。", { exact: true });
    const create = dialog.getByRole("button", { name: "新建端口转发", exact: true });
    const name = page.getByRole("textbox", { name: "名称", exact: true });
    await empty.waitFor();
    await create.click();
    await name.fill("Unsaved rule");
    await page.getByRole("button", { name: "取消", exact: true }).click();
    await empty.waitFor();

    await create.click();
    assert.equal(await name.inputValue(), "");
    await name.fill("Dashboard");
    await page.getByRole("textbox", { name: /^本机端口/ }).fill("18000");
    await page.getByRole("textbox", { name: /^远程端口/ }).fill("8000");
    await page.getByRole("button", { name: "保存", exact: true }).click();
    await page.getByText(/Remote password \/ Dashboard/).waitFor();
    const password = page.getByPlaceholder("SSH 密码", { exact: true });
    await password.fill("wrong");
    await password.press("Enter");
    const error = page.getByRole("alert").filter({ hasText: "Forward authentication failed" });
    await error.getByRole("button", { name: "关闭", exact: true }).click({ timeout: 4000 });
    await error.waitFor({ state: "hidden" });
    await password.fill("correct");
    await password.press("Enter");
    await dialog.getByText("Dashboard", { exact: true }).waitFor();
    await dialog.getByText(/127\.0\.0\.1:18000 → 127\.0\.0\.1:8000/).waitFor();
    await dialog.getByRole("button", { name: "断开", exact: true }).waitFor();
    await dialog.getByRole("button", { name: "编辑", exact: true }).click();
    assert.equal(await name.inputValue(), "Dashboard");
    await name.fill("Updated dashboard");
    await page.getByRole("button", { name: "保存", exact: true }).click();
    await dialog.getByText("Updated dashboard", { exact: true }).waitFor();
    await dialog.getByRole("button", { name: "删除", exact: true }).click();
    await empty.waitFor();
    await dialog.getByRole("button", { name: "关闭", exact: true }).click();
    await dialog.waitFor({ state: "hidden" });
    assert.deepEqual(errors, []);
  }, { connectLocal: false }));

test("changing a running port opens the actual local listener after a port conflict", () =>
  withPage(async (page, errors) => {
    await page.evaluate(() => {
      const { hosts, forward } = window.fixture;
      hosts[0].forwards = [forward("Web", "18000", "running")];
      hosts[3].forwards = [forward("API", "9000", "running")];
      window.fixture.busyLocalPort = 18000;
    });
    await page.getByRole("button", { name: "主页", exact: true }).click();
    const row = page.getByText("API", { exact: true }).locator("xpath=../..");
    await row.getByRole("button", { name: "更改端口号", exact: true }).click();
    const editor = page.getByRole("dialog", { name: /更改端口号/ });
    const port = editor.getByRole("textbox", { name: /新端口号/ });
    assert.equal(await port.evaluate((input) => input.value.slice(input.selectionStart, input.selectionEnd)), "8000");
    await port.fill("18000");
    await port.press("Enter");
    await editor.waitFor({ state: "hidden" });
    await page.getByRole("status").filter({ hasText: "本机端口 18000 已被占用，已改用 18001" }).waitFor({ timeout: 4000 });
    await row.getByTitle("127.0.0.1:18001 → 127.0.0.1:18000").waitFor();
    await row.getByRole("button", { name: "在浏览器打开", exact: true }).click();
    assert.deepEqual(await page.evaluate(() => window.fixture.requests.filter(
      ({ command }) => command === "change_forward_port" || command === "open_url",
    )), [
      { command: "change_forward_port", hostId: "slow", forwardId: "API", port: 18000 },
      { command: "open_url", url: "http://127.0.0.1:18001" },
    ]);
    assert.deepEqual(errors, []);
  }, { connectLocal: false }));

test("changing a stopped port validates input and keeps automatic reconnect idle", () =>
  withPage(async (page, errors) => {
    await page.evaluate(() => {
      const { hosts, forward } = window.fixture;
      hosts[0].pinned = true;
      hosts[0].forwards = [{ ...forward("API", "8000", "stopped"), keepConnected: true }];
    });
    const nav = (name) => page.getByRole("navigation").getByRole("button", { name, exact: true }).click();
    const change = (scope) => scope.getByRole("button", { name: "更改端口号", exact: true }).click();
    const editor = page.getByRole("dialog", { name: /更改端口号/ });
    const port = editor.getByRole("textbox", { name: /新端口号/ });
    const save = editor.getByRole("button", { name: "保存", exact: true });
    await nav("主页");
    await page.getByRole("group", { name: "Remote ready" }).getByRole("button", { name: "端口转发" }).click();
    const pinned = page.getByRole("dialog", { name: /端口转发.*Remote ready/ });
    await change(pinned);
    for (const invalid of ["0", "1.5", "65536"]) {
      await port.fill(invalid);
      await editor.getByText("请输入 1 到 65535 之间的整数。").waitFor();
      assert.ok(await save.isDisabled());
      await port.press("Enter");
      assert.ok(await editor.isVisible());
    }
    await port.fill("9090");
    await editor.getByRole("button", { name: "取消", exact: true }).click();
    await change(pinned);
    assert.equal(await port.inputValue(), "8000");
    await port.fill("65535");
    await save.click();
    const route = "127.0.0.1:65535 → 127.0.0.1:65535";
    await pinned.getByTitle(route).waitFor();
    await pinned.getByText("已停止", { exact: true }).waitFor();
    await pinned.locator("header").getByRole("button", { name: "关闭", exact: true }).click();

    await nav("端口转发");
    await page.getByRole("button", { name: /^Remote ready\b/ }).click();
    const details = page.getByRole("region", { name: "Remote ready" });
    await change(details);
    await port.fill("8080");
    await port.press("Escape");
    await editor.waitFor({ state: "hidden" });
    await details.getByTitle(route).waitFor();
    assert.deepEqual(await page.evaluate(() => window.fixture.requests.filter(({ command }) =>
      command.includes("forward") || command === "probe_connection",
    )), [{ command: "change_forward_port", hostId: "ready", forwardId: "API", port: 65535 }]);
    assert.deepEqual(errors, []);
  }, { connectLocal: false }));
