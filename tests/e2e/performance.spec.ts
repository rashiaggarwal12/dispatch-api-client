import { expect, test } from "@playwright/test";
import { startEchoServer } from "@dispatch/echo-server";
import { newRequestDef } from "@dispatch/shared";
import type { DispatchApi } from "../../apps/desktop/src/preload/api-types";
import { launchApp, newUserDataDir } from "./helpers";

/**
 * The performance targets from the spec, measured on the production build. Numbers are logged
 * so a run shows how much headroom there is.
 */
type AppWindow = Window & { api: DispatchApi };

// Shared CI runners are slower and noisier than the laptop these targets are for.
test.skip(!!process.env["CI"], "performance targets are checked on a developer machine");

const median = (xs: number[]): number => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)]!;

test("the window is usable within 2 s of launch", async () => {
  const dir = newUserDataDir();
  const started = Date.now();
  const { app, page } = await launchApp(dir);
  try {
    await expect(page.getByLabel("Request URL")).toBeVisible();
    const elapsed = Date.now() - started;
    console.log(`launch to usable window: ${elapsed} ms`);
    expect(elapsed).toBeLessThan(2_000);
  } finally {
    await app.close();
  }
});

test("the app adds under 15 ms on top of a localhost request", async () => {
  const echo = await startEchoServer();
  const { app, page } = await launchApp();
  try {
    const request = newRequestDef({ url: `${echo.httpUrl}/echo?x=1` });
    const overheads = await page.evaluate(async (request) => {
      const { api } = window as unknown as AppWindow;
      const out: number[] = [];
      for (let i = 0; i < 40; i++) {
        const started = performance.now();
        const result = await api.http.send({ executionId: crypto.randomUUID(), request });
        const total = result.timing?.total ?? 0;
        if (i >= 5) out.push(performance.now() - started - total); // skip warm-up
      }
      return out;
    }, request);
    const m = median(overheads);
    console.log(
      `app overhead per send (renderer → main → history → renderer): median ${m.toFixed(1)} ms`,
    );
    expect(m).toBeLessThan(15);
  } finally {
    await app.close();
    await echo.close();
  }
});

test("the sidebar handles 2,000 items", async () => {
  const { app, page } = await launchApp();
  try {
    // 20 folders of 100 requests, imported as one Postman collection.
    const collection = {
      info: {
        name: "Big API",
        schema: "https://schema.getpostman.com/json/collection/v2.1.0/collection.json",
      },
      item: Array.from({ length: 20 }, (_, f) => ({
        name: `Folder ${f + 1}`,
        item: Array.from({ length: 100 }, (_, r) => ({
          name: `Request ${f + 1}.${r + 1}`,
          request: { method: "GET", url: `http://127.0.0.1/${f}/${r}` },
        })),
      })),
    };
    const tree = page.getByRole("tree", { name: "Collections" });
    const started = Date.now();
    await page.evaluate(async (text) => {
      await (window as unknown as AppWindow).api.importExport.importText(text);
    }, JSON.stringify(collection));
    await page.reload();
    await expect(tree.getByText("Request 20.100", { exact: true })).toBeAttached({
      timeout: 10_000,
    });
    console.log(`import 2,000 requests and render the expanded tree: ${Date.now() - started} ms`);
    expect(await tree.getByRole("treeitem").count()).toBe(2_021);

    // Scrolling through the whole tree: the slowest frame stays well under 100 ms.
    const frames = await page.evaluate(async () => {
      // The nearest ancestor of the tree that scrolls.
      let scroller = document.querySelector('[role="tree"]') as HTMLElement;
      while (scroller.scrollHeight <= scroller.clientHeight + 100) {
        scroller = scroller.parentElement as HTMLElement;
      }
      const times: number[] = [];
      let last = performance.now();
      for (let i = 0; i <= 60; i++) {
        scroller.scrollTop = (scroller.scrollHeight * i) / 60;
        await new Promise(requestAnimationFrame);
        const now = performance.now();
        times.push(now - last);
        last = now;
      }
      return times.slice(1);
    });
    const slowest = Math.max(...frames);
    console.log(
      `scrolling the tree: median frame ${median(frames).toFixed(1)} ms, slowest ${slowest.toFixed(1)} ms`,
    );
    expect(slowest).toBeLessThan(100);
  } finally {
    await app.close();
  }
});
