import { expect, test, type Page } from "@playwright/test";

function trackRuntimeErrors(page: Page) {
  const errors: string[] = [];
  page.on("pageerror", (err) => {
    errors.push(`pageerror: ${err.message}`);
  });
  page.on("console", (msg) => {
    if (msg.type() === "error") {
      errors.push(`console.error: ${msg.text()}`);
    }
  });
  return errors;
}

test.describe("Bodhi E2E Smoke Suite (Mobile PWA)", () => {
  test("public timer runs without sign-in, supports pause/resume, Zen Dim, and reset", async ({
    page,
  }) => {
    const errors = trackRuntimeErrors(page);

    await page.goto("/");
    await expect(page.getByText("Bodhi", { exact: true })).toBeVisible();
    await expect(
      page.getByRole("button", { name: "Iniciar sessão" })
    ).toBeVisible();

    // Select 5m preset and start session
    await page.getByRole("button", { name: "5m", exact: true }).click();
    await page.getByRole("button", { name: "Iniciar sessão" }).click();

    // Wait for running or warmup phase controls
    await expect(page.getByRole("button", { name: "Pausar" })).toBeVisible();

    // Activate and wake Zen Dim Mode
    await page.getByRole("button", { name: "Escurecer tela" }).click();
    const wakeOverlay = page.getByRole("button", {
      name: "Despertar tela escurecida",
    });
    await expect(wakeOverlay).toBeVisible();
    await expect(
      page.getByText("Toque em qualquer lugar para despertar")
    ).toBeVisible();
    await wakeOverlay.click();
    await expect(wakeOverlay).toBeHidden();

    // Pause, resume, and finish
    await page.getByRole("button", { name: "Pausar" }).click();
    await expect(page.getByText("Pausado")).toBeVisible();
    await page.getByRole("button", { name: "Retomar" }).click();
    await expect(page.getByRole("button", { name: "Pausar" })).toBeVisible();

    await page.getByRole("button", { name: "Encerrar" }).click();
    await expect(
      page.getByRole("button", { name: "Iniciar sessão" })
    ).toBeVisible();

    expect(errors).toEqual([]);
  });

  test("timer duration supports inline click-to-edit with clamping, Escape cancel, and commit on start", async ({
    page,
  }) => {
    const errors = trackRuntimeErrors(page);

    await page.goto("/");

    const editDurationTrigger = page
      .getByRole("button", { name: "Editar duração em minutos" })
      .first();
    await expect(editDurationTrigger).toBeVisible();

    // Edit to 25 minutes and confirm with Enter
    await editDurationTrigger.click();
    const durationInput = page.getByRole("textbox", {
      name: "Duração em minutos",
    });
    await expect(durationInput).toBeFocused();
    await durationInput.fill("25");
    await durationInput.press("Enter");
    await expect(page.getByText("25:00", { exact: true })).toBeVisible();

    // Out-of-range value clamps silently to 180 minutes (3:00:00)
    await editDurationTrigger.click();
    await durationInput.fill("999");
    await durationInput.press("Enter");
    await expect(page.getByText("3:00:00", { exact: true })).toBeVisible();

    // Escape cancels and restores previous duration
    await editDurationTrigger.click();
    await durationInput.fill("7");
    await durationInput.press("Escape");
    await expect(page.getByText("3:00:00", { exact: true })).toBeVisible();

    // Clicking Begin Session while editing commits and starts immediately
    await editDurationTrigger.click();
    await durationInput.fill("12");
    await page.getByRole("button", { name: "Iniciar sessão" }).click();
    await expect(page.getByRole("button", { name: "Pausar" })).toBeVisible();
    await page.getByRole("button", { name: "Encerrar" }).click();
    await expect(page.getByText("12:00", { exact: true })).toBeVisible();

    expect(errors).toEqual([]);
  });

  test("V9 Open-Ended mode, Guided Breathing flow, and 3x closing bell persist cleanly", async ({
    page,
  }) => {
    const errors = trackRuntimeErrors(page);

    await page.goto("/");

    // Capture Timer dial Y-position for vertical alignment consistency
    const timerDial = page.locator("section > div.rounded-full").first();
    const timerBox = await timerDial.boundingBox();
    expect(timerBox).not.toBeNull();

    // Switch to Open-Ended mode and verify dial stays vertically aligned
    await page.getByRole("tab", { name: "Livre", exact: true }).click();
    await expect(page.getByText("Sessão livre")).toBeVisible();
    const openBox = await timerDial.boundingBox();
    expect(openBox).not.toBeNull();
    expect(Math.abs((openBox?.y ?? 0) - (timerBox?.y ?? 0))).toBeLessThanOrEqual(2);

    await page.getByRole("button", { name: "Iniciar sessão" }).click();
    await expect(page.getByRole("button", { name: "Pausar" })).toBeVisible();
    await page.getByRole("button", { name: "Encerrar" }).click();
    await expect(
      page.getByRole("button", { name: "Iniciar sessão" })
    ).toBeVisible();

    // Configure 3x closing bell strikes in End sound picker
    await page.getByRole("button", { name: /^Fim/ }).click();
    await page.getByRole("button", { name: "3×", exact: true }).click();
    await page.getByRole("button", { name: "Fechar seletor de som" }).click();
    await expect(page.getByRole("button", { name: /3×/ })).toBeVisible();

    // Switch to Guided Breathing sub-mode and verify dial alignment + single-line Box rhythm
    await page.getByRole("tab", { name: "Respiração", exact: true }).click();
    const rhythmEl = page.getByLabel("4 · 4 · 4 · 4");
    await expect(rhythmEl).toBeVisible();
    const breatheBox = await timerDial.boundingBox();
    const rhythmBox = await rhythmEl.boundingBox();
    expect(breatheBox).not.toBeNull();
    expect(rhythmBox).not.toBeNull();
    expect(Math.abs((breatheBox?.y ?? 0) - (timerBox?.y ?? 0))).toBeLessThanOrEqual(2);
    expect(rhythmBox!.height).toBeLessThan(38);
    expect(rhythmBox!.width).toBeLessThan(breatheBox!.width - 24);

    await page.getByRole("button", { name: "4-7-8", exact: true }).click();
    await expect(page.getByLabel("4 · 7 · 8")).toBeVisible();

    await page.getByRole("button", { name: "Iniciar respiração" }).click();
    await expect(page.getByRole("button", { name: "Pausar" })).toBeVisible();

    await page.getByRole("button", { name: "Escurecer tela" }).click();
    const wakeOverlay = page.getByRole("button", {
      name: "Despertar tela escurecida",
    });
    await expect(wakeOverlay).toBeVisible();
    await wakeOverlay.click();
    await expect(wakeOverlay).toBeHidden();

    await page.getByRole("button", { name: "Encerrar" }).click();
    await expect(
      page.getByRole("button", { name: "Iniciar respiração" })
    ).toBeVisible();

    // Switch to Retention breathing mode and verify dial alignment + protocol flow
    await page.getByRole("tab", { name: "Retenção", exact: true }).click();
    await expect(page.getByLabel("3 × 30")).toBeVisible();
    const retentionBox = await timerDial.boundingBox();
    expect(retentionBox).not.toBeNull();
    expect(
      Math.abs((retentionBox?.y ?? 0) - (timerBox?.y ?? 0))
    ).toBeLessThanOrEqual(2);

    // Customize rounds, pace, and protocol sheet
    await page.getByRole("button", { name: "Aumentar 1 rodada" }).click();
    await expect(page.getByLabel("4 × 30")).toBeVisible();
    await page.getByRole("button", { name: "Rápido", exact: true }).click();
    await page.getByRole("button", { name: /^Protocolo/ }).click();
    await expect(page.getByRole("dialog").getByRole("switch")).toHaveCount(0);
    await page.getByRole("button", { name: "20", exact: true }).click();
    await page.getByRole("button", { name: "Pronto", exact: true }).click();
    await expect(page.getByLabel("4 × 20")).toBeVisible();

    // Start Retention session -> skip to empty-lung hold -> trigger recovery -> Zen Dim -> finish
    await page.getByRole("button", { name: "Iniciar retenção" }).click();
    await expect(page.getByRole("button", { name: "Segurar agora" })).toBeVisible();

    await page.getByRole("button", { name: "Segurar agora" }).click();
    await expect(
      page.getByRole("button", { name: "Inspirar e recuperar" }).first()
    ).toBeVisible();
    const holdHint = page.getByText("Toque quando quiser inspirar");
    const holdRing = page.locator('svg[width="152"]');
    await expect(holdHint).toBeVisible();
    const [hintBox, ringBox] = await Promise.all([
      holdHint.boundingBox(),
      holdRing.boundingBox(),
    ]);
    expect(hintBox).not.toBeNull();
    expect(ringBox).not.toBeNull();
    expect(hintBox!.y).toBeGreaterThanOrEqual(ringBox!.y + ringBox!.height);

    await page.getByRole("button", { name: "Inspirar e recuperar" }).last().click();
    await expect(page.getByText("Inspire fundo")).toBeVisible();

    await page.getByRole("button", { name: "Escurecer tela" }).click();
    await expect(wakeOverlay).toBeVisible();
    await wakeOverlay.click();
    await expect(wakeOverlay).toBeHidden();

    await page.getByRole("button", { name: "Encerrar" }).click();
    await expect(
      page.getByRole("button", { name: "Iniciar retenção" })
    ).toBeVisible();

    expect(errors).toEqual([]);
  });

  test("sound picker updates background sound and local practice presets persist across reload", async ({
    page,
  }) => {
    const errors = trackRuntimeErrors(page);

    await page.goto("/");

    // Open Background sound picker sheet and select Gentle Rain (Chuva Suave)
    await page.getByRole("button", { name: /Fundo/ }).click();
    await expect(page.getByText("Som de fundo")).toBeVisible();
    await page.getByRole("button", { name: "Chuva Suave", exact: true }).click();
    await page.getByRole("button", { name: "Fechar seletor de som" }).click();
    await expect(page.getByRole("button", { name: /Chuva Suave/ })).toBeVisible();

    // Save a local practice preset
    await page.getByRole("button", { name: "Salvar preset" }).click();
    await page
      .getByPlaceholder("Nome do preset (ex.: Manhã, Foco)")
      .fill("Morning Calm");
    await page.getByRole("button", { name: "Salvar", exact: true }).click();
    await expect(
      page.getByRole("button", { name: /^Morning Calm/ })
    ).toBeVisible();

    // Reload and verify persistence in localStorage
    await page.reload();
    await expect(
      page.getByRole("button", { name: /^Morning Calm/ })
    ).toBeVisible();
    await expect(page.getByRole("button", { name: /Chuva Suave/ })).toBeVisible();

    // Enter edit mode and delete the preset cleanly
    await page.getByRole("button", { name: "Editar", exact: true }).click();
    await page
      .getByRole("button", { name: "Excluir preset Morning Calm" })
      .click();
    await expect(
      page.getByRole("button", { name: /^Morning Calm/ })
    ).toBeHidden();

    expect(errors).toEqual([]);
  });

  test("global language switcher (PT-BR default, EN, ES) with SVG flags and theme toggle persist across reload", async ({
    page,
  }) => {
    const errors = trackRuntimeErrors(page);

    await page.goto("/");
    await expect(page.locator("html")).toHaveAttribute("lang", "pt-BR");

    const ptSwitcher = page.getByRole("button", { name: "Trocar idioma" });
    await expect(ptSwitcher).toHaveAttribute("data-locale", "pt-BR");
    await expect(ptSwitcher.locator('[data-flag="pt-BR"]')).toBeVisible();

    // Open language popover and verify all 3 options are listed
    await ptSwitcher.click();
    const menu = page.getByRole("menu", { name: "Trocar idioma" });
    await expect(menu).toBeVisible();
    await expect(
      menu.getByRole("menuitemradio", { name: "Português" })
    ).toHaveAttribute("aria-checked", "true");
    await expect(
      menu.getByRole("menuitemradio", { name: "English" })
    ).toBeVisible();
    await expect(
      menu.getByRole("menuitemradio", { name: "Español" })
    ).toBeVisible();

    // Switch to English (US flag)
    await menu.getByRole("menuitemradio", { name: "English" }).click();
    await expect(page.locator("html")).toHaveAttribute("lang", "en");
    await expect(
      page.getByRole("button", { name: "Begin session" })
    ).toBeVisible();
    await expect(page.getByRole("button", { name: "Guided" })).toBeVisible();
    await expect(page.getByRole("button", { name: "History" })).toBeVisible();
    const enSwitcher = page.getByRole("button", { name: "Switch language" });
    await expect(enSwitcher.locator('[data-flag="en"]')).toBeVisible();

    // Switch to Spanish (Spain flag)
    await enSwitcher.click();
    await page.getByRole("menuitemradio", { name: "Español" }).click();
    await expect(page.locator("html")).toHaveAttribute("lang", "es");
    await expect(
      page.getByRole("button", { name: "Iniciar sesión" })
    ).toBeVisible();
    await expect(page.getByRole("button", { name: "Guiadas" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Historial" })).toBeVisible();
    const esSwitcher = page.getByRole("button", { name: "Cambiar idioma" });
    await expect(esSwitcher.locator('[data-flag="es"]')).toBeVisible();

    // Toggle theme (default light -> dark)
    const initialIsDark = await page
      .locator("html")
      .evaluate((el) => el.classList.contains("dark"));
    await page
      .getByRole("button", {
        name: initialIsDark
          ? "Cambiar a tema claro"
          : "Cambiar a tema oscuro",
      })
      .click();
    await expect
      .poll(() =>
        page.locator("html").evaluate((el) => el.classList.contains("dark"))
      )
      .toBe(!initialIsDark);

    // Reload and verify both Spanish locale and theme persist
    await page.reload();
    await expect(page.locator("html")).toHaveAttribute("lang", "es");
    await expect(
      page.getByRole("button", { name: "Iniciar sesión" })
    ).toBeVisible();
    const afterReloadIsDark = await page
      .locator("html")
      .evaluate((el) => el.classList.contains("dark"));
    expect(afterReloadIsDark).toBe(!initialIsDark);

    expect(errors).toEqual([]);
  });

  test("navigation tabs render signed-out states cleanly and /api/health responds 200", async ({
    page,
    request,
  }) => {
    const errors = trackRuntimeErrors(page);

    const healthRes = await request.get("/api/health");
    expect(healthRes.status()).toBe(200);
    const healthBody = (await healthRes.json()) as { status: string };
    expect(healthBody.status).toBe("ok");

    // Verify all 13 bundled acoustic audio samples (breath, bells, nature loops) serve cleanly for offline caching
    const expectedAudioAssets: Array<{ path: string; minBytes: number }> = [
      { path: "/audio/breath-inhale-short.mp3", minBytes: 10_000 },
      { path: "/audio/breath-exhale-short.mp3", minBytes: 10_000 },
      { path: "/audio/breath-inhale-medium.mp3", minBytes: 10_000 },
      { path: "/audio/breath-exhale-medium.mp3", minBytes: 10_000 },
      { path: "/audio/breath-inhale-long.mp3", minBytes: 10_000 },
      { path: "/audio/breath-exhale-long.mp3", minBytes: 10_000 },
      { path: "/audio/bells/singing-bowl.mp3", minBytes: 10_000 },
      { path: "/audio/bells/tibetan-healing-bowl.mp3", minBytes: 10_000 },
      { path: "/audio/bells/deep-gong.mp3", minBytes: 10_000 },
      { path: "/audio/bells/soft-chime.mp3", minBytes: 10_000 },
      { path: "/audio/bells/wood-block.mp3", minBytes: 4_000 },
      { path: "/audio/ambient/gentle-rain.mp3", minBytes: 50_000 },
      { path: "/audio/ambient/ocean-waves.mp3", minBytes: 50_000 },
    ];
    for (const asset of expectedAudioAssets) {
      const audioRes = await request.get(asset.path);
      expect(audioRes.status()).toBe(200);
      expect(audioRes.headers()["content-type"]).toContain("audio/mpeg");
      const bytes = await audioRes.body();
      expect(bytes.byteLength).toBeGreaterThan(asset.minBytes);
    }

    await page.goto("/");

    await page.getByRole("button", { name: "Guiadas" }).click();
    await expect(
      page.getByRole("heading", { name: "Meditações guiadas" })
    ).toBeVisible();

    await page.getByRole("button", { name: "Histórico" }).click();
    await expect(
      page.getByRole("heading", { name: "Histórico de meditação" })
    ).toBeVisible();

    await page.getByRole("button", { name: "Timer", exact: true }).click();
    await expect(
      page.getByRole("button", { name: "Iniciar sessão" })
    ).toBeVisible();

    expect(errors).toEqual([]);
  });

  test("timer remains 100% usable in simulated offline mode", async ({
    context,
    page,
  }) => {
    await page.goto("/");
    await expect(
      page.getByRole("button", { name: "Iniciar sessão" })
    ).toBeVisible();

    await context.setOffline(true);
    await page.evaluate(() => {
      window.dispatchEvent(new Event("offline"));
    });

    await expect(page.getByText("Offline · Timer pronto")).toBeVisible();

    await page.getByRole("button", { name: "Iniciar sessão" }).click();
    await expect(page.getByRole("button", { name: "Pausar" })).toBeVisible();
    await page.getByRole("button", { name: "Encerrar" }).click();
    await expect(
      page.getByRole("button", { name: "Iniciar sessão" })
    ).toBeVisible();
  });

  test("PWA cold-opens cleanly from Service Worker cache in Airplane Mode and under hanging/degraded internet", async ({
    context,
    page,
  }) => {
    const errors = trackRuntimeErrors(page);

    await page.goto("/");
    await expect(
      page.getByRole("button", { name: "Iniciar sessão" })
    ).toBeVisible();

    // Wait for Service Worker to become active and precache "/" + its /_next/static/* chunks
    await page.evaluate(async () => {
      if (!("serviceWorker" in navigator)) return;
      await navigator.serviceWorker.ready;
      const deadline = Date.now() + 10_000;
      while (Date.now() < deadline) {
        const cache = await caches.open("bodhi-offline-v11");
        const keys = await cache.keys();
        const urls = keys.map((req) => new URL(req.url).pathname);
        const hasRoot = urls.includes("/");
        const hasNextJs = urls.some(
          (p) => p.startsWith("/_next/static/") && p.endsWith(".js")
        );
        const hasNextCss = urls.some(
          (p) => p.startsWith("/_next/static/") && p.endsWith(".css")
        );
        if (hasRoot && hasNextJs && hasNextCss && navigator.serviceWorker.controller) {
          return;
        }
        await new Promise((resolve) => setTimeout(resolve, 100));
      }
      throw new Error("Timed out waiting for SW shell + static asset precache");
    });

    // 1. Cold reload in Airplane Mode: must open cleanly from cached "/" + /_next/static/* chunks
    await context.setOffline(true);
    await page.reload({ waitUntil: "domcontentloaded" });
    await expect(
      page.getByRole("button", { name: "Iniciar sessão" })
    ).toBeVisible();
    await page.getByRole("button", { name: "Iniciar sessão" }).click();
    await expect(page.getByRole("button", { name: "Pausar" })).toBeVisible();
    await page.getByRole("button", { name: "Encerrar" }).click();

    // 2. Simulate degraded/hanging internet (lie-fi): online=true, navigation hangs >10s
    await context.setOffline(false);
    const pendingRouteReleases: Array<() => void> = [];
    await context.route("**/*", async (route) => {
      const req = route.request();
      const url = new URL(req.url());
      if (req.isNavigationRequest() || url.pathname === "/") {
        await new Promise<void>((resolve) => {
          pendingRouteReleases.push(resolve);
          setTimeout(resolve, 15_000);
        });
        await route.abort("timedout").catch(() => {});
        return;
      }
      await route.continue();
    });

    const startTime = Date.now();
    await page.goto("/?mode=open", { waitUntil: "domcontentloaded" });
    await expect(page.getByText("Sessão livre")).toBeVisible({ timeout: 7_000 });
    const elapsedMs = Date.now() - startTime;
    // Must open via SW 3s fallback instead of hanging for 15s
    expect(elapsedMs).toBeLessThan(8_000);

    // Clean up hung route promises before finishing test
    await context.unrouteAll({ behavior: "ignoreErrors" });
    for (const release of pendingRouteReleases) {
      release();
    }

    expect(errors).toEqual([]);
  });

  test("offline guided playlists render sub-selector, detail view, and queue player controls cleanly", async ({
    context,
    page,
  }) => {
    const errors = trackRuntimeErrors(page);

    await page.goto("/");

    // Seed offline guided tracks + playlists snapshot and cached audio response
    await page.evaluate(async () => {
      const audioResp = await fetch("/audio/bells/soft-chime.mp3");
      const blob = await audioResp.blob();
      const cache = await window.caches.open("bodhi-user-audio-v1");
      await cache.put(
        "/_bodhi_offline_audio/e2e-track-1",
        new Response(blob, {
          status: 200,
          headers: { "Content-Type": "audio/mpeg" },
        })
      );
      await cache.put(
        "/_bodhi_offline_audio/e2e-track-2",
        new Response(blob, {
          status: 200,
          headers: { "Content-Type": "audio/mpeg" },
        })
      );

      window.localStorage.setItem(
        "bodhi.offline.guided-tracks.v1",
        JSON.stringify({
          tracks: [
            {
              id: "e2e-track-1",
              provider: "DIRECT_AUDIO",
              url: "https://cdn.example.com/day1.mp3",
              externalId: "cdn.example.com/day1.mp3",
              title: "Dia 1 Respiração",
              author: "Bodhi",
              thumbnailUrl: null,
              tags: ["Morning"],
              isFavorite: false,
              createdAt: "2026-11-26T00:00:00.000Z",
            },
            {
              id: "e2e-track-2",
              provider: "DIRECT_AUDIO",
              url: "https://cdn.example.com/day2.mp3",
              externalId: "cdn.example.com/day2.mp3",
              title: "Dia 2 Escaneamento",
              author: "Bodhi",
              thumbnailUrl: null,
              tags: [],
              isFavorite: false,
              createdAt: "2026-11-26T00:00:00.000Z",
            },
          ],
          playlists: [
            {
              id: "e2e-pl-1",
              name: "Rotina Matinal",
              description: "Sequência de dois dias",
              trackIds: ["e2e-track-1", "e2e-track-2"],
              createdAt: "2026-11-26T00:00:00.000Z",
              updatedAt: "2026-11-26T00:00:00.000Z",
            },
          ],
          savedAudio: {
            "e2e-track-1": {
              bytes: blob.size,
              contentType: "audio/mpeg",
              savedAt: "2026-11-26T00:00:00.000Z",
            },
            "e2e-track-2": {
              bytes: blob.size,
              contentType: "audio/mpeg",
              savedAt: "2026-11-26T00:00:00.000Z",
            },
          },
        })
      );
      // Wait for Service Worker precache installation before entering Airplane Mode
      if ("serviceWorker" in navigator) {
        await navigator.serviceWorker.ready;
      }
    });

    await context.setOffline(true);
    await page.evaluate(() => {
      window.dispatchEvent(new Event("offline"));
    });

    await page.getByRole("button", { name: "Guiadas" }).click();

    // Switch to Playlists sub-tab and open the cached playlist
    await page.getByRole("tab", { name: "Playlists", exact: true }).click();
    await expect(page.getByText("Rotina Matinal")).toBeVisible();
    await page.getByText("Rotina Matinal").click();

    // Verify playlist detail view and start sequence playback
    await expect(page.getByText("Sequência de dois dias")).toBeVisible();
    await page.getByRole("button", { name: "Tocar sequência" }).click();

    // Verify queue indicator, default auto-advance OFF, and manual Next Track switch
    await expect(page.getByText("Faixa 1 de 2")).toBeVisible();
    const autoAdvanceBtn = page.getByRole("button", {
      name: /Avanço automático: Desativado/i,
    });
    await expect(autoAdvanceBtn).toBeVisible();
    await autoAdvanceBtn.click();
    await expect(
      page.getByRole("button", { name: /Avanço automático: Ativado/i })
    ).toBeVisible();

    await page.getByRole("button", { name: "Próxima", exact: true }).click();
    await expect(page.getByText("Faixa 2 de 2")).toBeVisible();
    await expect(
      page.getByRole("heading", { name: "Dia 2 Escaneamento" })
    ).toBeVisible();

    expect(errors).toEqual([]);
  });

  test("browser Back/Forward navigates tabs, sub-modes, reloads, and closes sheets without reopening on Forward", async ({
    page,
  }) => {
    const errors = trackRuntimeErrors(page);

    await page.goto("/");
    expect(new URL(page.url()).search).toBe("");

    // Navigate through Timer sub-modes and top-level tabs
    await page.getByRole("tab", { name: "Livre", exact: true }).click();
    await expect(page).toHaveURL(/\/\?mode=open$/);

    await page.getByRole("tab", { name: "Respiração", exact: true }).click();
    await expect(page).toHaveURL(/\/\?mode=breathe$/);

    await page.getByRole("tab", { name: "Retenção", exact: true }).click();
    await expect(page).toHaveURL(/\/\?mode=breathe&breath=retention$/);

    await page.getByRole("button", { name: "Guiadas" }).click();
    await expect(page).toHaveURL(/\/\?tab=guided$/);

    await page.getByRole("button", { name: "Histórico" }).click();
    await expect(page).toHaveURL(/\/\?tab=history$/);
    await expect(
      page.getByRole("heading", { name: "Histórico de meditação" })
    ).toBeVisible();

    // Reloading preserves the active History tab
    await page.reload();
    await expect(page).toHaveURL(/\/\?tab=history$/);
    await expect(
      page.getByRole("heading", { name: "Histórico de meditação" })
    ).toBeVisible();

    // Step Back through the full navigation stack
    await page.goBack();
    await expect(page).toHaveURL(/\/\?tab=guided$/);
    await expect(
      page.getByRole("heading", { name: "Meditações guiadas" })
    ).toBeVisible();

    await page.goBack();
    await expect(page).toHaveURL(/\/\?mode=breathe&breath=retention$/);
    await expect(page.getByRole("button", { name: "Iniciar retenção" })).toBeVisible();

    await page.goBack();
    await expect(page).toHaveURL(/\/\?mode=breathe$/);
    await expect(
      page.getByRole("button", { name: "Iniciar respiração" })
    ).toBeVisible();

    await page.goBack();
    await expect(page).toHaveURL(/\/\?mode=open$/);
    await expect(page.getByText("Sessão livre")).toBeVisible();

    await page.goBack();
    await expect(page).toHaveURL(/\/$/);
    await expect(page.getByRole("button", { name: "5m", exact: true })).toBeVisible();

    // Step Forward cleanly back to Breathing
    await page.goForward();
    await expect(page).toHaveURL(/\/\?mode=open$/);
    await page.goForward();
    await expect(page).toHaveURL(/\/\?mode=breathe$/);

    // Return to Timer and verify Bottom Sheet closes on Back and never reopens on Forward
    await page.goBack();
    await page.goBack();
    await expect(page).toHaveURL(/\/$/);

    await page.getByRole("button", { name: /Fundo/ }).click();
    await expect(page.getByText("Som de fundo")).toBeVisible();

    await page.goBack();
    await expect(page.getByText("Som de fundo")).toBeHidden();
    await expect(page).toHaveURL(/\/$/);

    await page.goForward();
    await page.waitForTimeout(150);
    await expect(page.getByText("Som de fundo")).toBeHidden();
    await expect(page).toHaveURL(/\/$/);

    expect(errors).toEqual([]);
  });

  test("touch swipe switches tabs, respects OS edge zones, navigates Playlist Detail back, and guards active sessions", async ({
    context,
    page,
  }) => {
    const errors = trackRuntimeErrors(page);

    const swipeMain = async (startX: number, endX: number, y = 320) => {
      await page.evaluate(
        ({ sx, ex, py }) => {
          const target = document.querySelector("main") ?? document.body;
          const makeTouch = (x: number) =>
            new Touch({
              identifier: 1,
              target,
              clientX: x,
              clientY: py,
              pageX: x,
              pageY: py,
              radiusX: 4,
              radiusY: 4,
              rotationAngle: 0,
              force: 0.5,
            });

          const startTouch = makeTouch(sx);
          target.dispatchEvent(
            new TouchEvent("touchstart", {
              bubbles: true,
              cancelable: true,
              touches: [startTouch],
              targetTouches: [startTouch],
              changedTouches: [startTouch],
            })
          );

          const steps = 6;
          for (let i = 1; i <= steps; i++) {
            const cx = sx + ((ex - sx) * i) / steps;
            const moveTouch = makeTouch(cx);
            target.dispatchEvent(
              new TouchEvent("touchmove", {
                bubbles: true,
                cancelable: true,
                touches: [moveTouch],
                targetTouches: [moveTouch],
                changedTouches: [moveTouch],
              })
            );
          }

          const endTouch = makeTouch(ex);
          target.dispatchEvent(
            new TouchEvent("touchend", {
              bubbles: true,
              cancelable: true,
              touches: [],
              targetTouches: [],
              changedTouches: [endTouch],
            })
          );
        },
        { sx: startX, ex: endX, py: y }
      );
    };

    await page.goto("/");

    // Swipe starting in the OS right edge zone must be ignored so native edge navigation stays intact
    await swipeMain(382, 160);
    await expect(page).toHaveURL(/\/$/);

    // Swipe left across main content: Timer -> Guided -> History
    await swipeMain(300, 110);
    await expect(page).toHaveURL(/\/\?tab=guided$/);
    await expect(
      page.getByRole("heading", { name: "Meditações guiadas" })
    ).toBeVisible();

    await swipeMain(300, 110);
    await expect(page).toHaveURL(/\/\?tab=history$/);
    await expect(
      page.getByRole("heading", { name: "Histórico de meditação" })
    ).toBeVisible();

    // Swipe right: History -> Guided -> Timer
    await swipeMain(100, 290);
    await expect(page).toHaveURL(/\/\?tab=guided$/);

    await swipeMain(100, 290);
    await expect(page).toHaveURL(/\/$/);

    // Active session guard: disable tab swipe, Back wakes Zen Dim first, then exits cleanly if < 10s
    await page.getByRole("button", { name: "Iniciar sessão" }).click();
    await expect(page.getByRole("button", { name: "Pausar" })).toBeVisible();

    // Horizontal swipe must be ignored while session is active
    await swipeMain(300, 100);
    await expect(page.getByRole("button", { name: "Pausar" })).toBeVisible();

    // Turn on Zen Dim and trigger Back -> wakes Zen Dim while keeping session running
    await page.getByRole("button", { name: "Escurecer tela" }).click();
    const wakeOverlay = page.getByRole("button", {
      name: "Despertar tela escurecida",
    });
    await expect(wakeOverlay).toBeVisible();

    await page.goBack();
    await expect(wakeOverlay).toBeHidden();
    await expect(page.getByRole("button", { name: "Pausar" })).toBeVisible();

    // Trigger Back again (< 10s) -> exits active timer cleanly back to idle setup
    await page.goBack();
    await expect(
      page.getByRole("button", { name: "Iniciar sessão" })
    ).toBeVisible();

    // Seed offline playlist to verify Playlist Detail swipe-right back + Player Back/Forward
    await page.evaluate(async () => {
      const audioResp = await fetch("/audio/bells/soft-chime.mp3");
      const blob = await audioResp.blob();
      const cache = await window.caches.open("bodhi-user-audio-v1");
      await cache.put(
        "/_bodhi_offline_audio/e2e-nav-track-1",
        new Response(blob, {
          status: 200,
          headers: { "Content-Type": "audio/mpeg" },
        })
      );
      window.localStorage.setItem(
        "bodhi.offline.guided-tracks.v1",
        JSON.stringify({
          tracks: [
            {
              id: "e2e-nav-track-1",
              provider: "DIRECT_AUDIO",
              url: "https://cdn.example.com/nav1.mp3",
              externalId: "cdn.example.com/nav1.mp3",
              title: "Navegação Calma",
              author: "Bodhi",
              thumbnailUrl: null,
              tags: [],
              isFavorite: false,
              createdAt: "2026-11-26T00:00:00.000Z",
            },
          ],
          playlists: [
            {
              id: "e2e-nav-pl-1",
              name: "Jornada Offline",
              description: "Teste de navegação",
              trackIds: ["e2e-nav-track-1"],
              createdAt: "2026-11-26T00:00:00.000Z",
              updatedAt: "2026-11-26T00:00:00.000Z",
            },
          ],
          savedAudio: {
            "e2e-nav-track-1": {
              bytes: blob.size,
              contentType: "audio/mpeg",
              savedAt: "2026-11-26T00:00:00.000Z",
            },
          },
        })
      );
      if ("serviceWorker" in navigator) {
        await navigator.serviceWorker.ready;
      }
    });

    await context.setOffline(true);
    await page.evaluate(() => {
      window.dispatchEvent(new Event("offline"));
    });

    await swipeMain(300, 100);
    await expect(page).toHaveURL(/\/\?tab=guided$/);
    await page.getByRole("tab", { name: "Playlists", exact: true }).click();
    await expect(page).toHaveURL(/\/\?tab=guided&view=playlists$/);

    await page.getByText("Jornada Offline").click();
    await expect(page).toHaveURL(
      /\/\?tab=guided&view=playlists&playlist=e2e-nav-pl-1$/
    );

    // Open sequence player -> Back returns to Playlist Detail -> Forward reopens Player paused/ready
    await page.getByRole("button", { name: "Tocar sequência" }).click();
    await expect(page).toHaveURL(
      /\/\?tab=guided&view=playlists&playlist=e2e-nav-pl-1&track=e2e-nav-track-1$/
    );
    await expect(
      page.getByRole("heading", { name: "Navegação Calma" })
    ).toBeVisible();

    await page.goBack();
    await expect(page).toHaveURL(
      /\/\?tab=guided&view=playlists&playlist=e2e-nav-pl-1$/
    );
    await expect(page.getByText("Teste de navegação")).toBeVisible();

    await page.goForward();
    await expect(page).toHaveURL(
      /\/\?tab=guided&view=playlists&playlist=e2e-nav-pl-1&track=e2e-nav-track-1$/
    );
    await expect(
      page.getByRole("heading", { name: "Navegação Calma" })
    ).toBeVisible();

    // Return to Playlist Detail and swipe right -> returns to Playlists list (not Timer tab)
    await page.goBack();
    await expect(page).toHaveURL(
      /\/\?tab=guided&view=playlists&playlist=e2e-nav-pl-1$/
    );
    await swipeMain(100, 290);
    await expect(page).toHaveURL(/\/\?tab=guided&view=playlists$/);
    await expect(page.getByText("Jornada Offline")).toBeVisible();

    expect(errors).toEqual([]);
  });

  test("timer completion omits mindful stillness copy and promotes Back to home as primary action", async ({
    page,
  }) => {
    const errors = trackRuntimeErrors(page);

    await page.clock.install();
    await page.goto("/");

    // Set duration to 1 minute and start session
    await page
      .getByRole("button", { name: "Editar duração em minutos" })
      .first()
      .click();
    const durationInput = page.getByRole("textbox", {
      name: "Duração em minutos",
    });
    await durationInput.fill("1");
    await durationInput.press("Enter");
    await page.getByRole("button", { name: "Iniciar sessão" }).click();
    await expect(page.getByRole("button", { name: "Pausar" })).toBeVisible();

    // Advance past the default 5s warm-up into active meditation, then past 1 minute
    await page.clock.fastForward(6_000);
    await expect(page.getByText("Meditando")).toBeVisible();
    await page.clock.fastForward(61_000);

    await expect(
      page.getByRole("heading", { name: "Sessão concluída" })
    ).toBeVisible();
    await expect(page.getByText(/presença e calma/i)).toHaveCount(0);

    const backHomeButton = page.getByRole("button", {
      name: "Voltar ao início",
    });
    const repeatButton = page.getByRole("button", { name: "Repetir" });
    await expect(backHomeButton).toBeVisible();
    await expect(repeatButton).toBeVisible();
    await expect(backHomeButton).toHaveClass(/bg-\[var\(--accent\)\]/);
    await expect(repeatButton).not.toHaveClass(/bg-\[var\(--accent\)\]/);

    // Back to home returns to the idle timer screen
    await backHomeButton.click();
    await expect(
      page.getByRole("button", { name: "Iniciar sessão" })
    ).toBeVisible();

    expect(errors).toEqual([]);
  });
});
