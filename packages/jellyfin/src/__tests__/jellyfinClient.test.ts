import { afterEach, describe, expect, it, vi } from "vitest";
import liveTvFixture from "../../../../spec/fixtures/live-tv-channels.json";
import { JellyfinClient, JellyfinHttpError } from "../jellyfinClient";
import type { HttpFetchFn } from "../types";

function jsonResponse(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

describe("JellyfinClient", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("sends X-Emby-Authorization header and updates auth on authenticateByName", async () => {
    const calls: Array<{ url: string; init?: RequestInit }> = [];
    const fetchMock: HttpFetchFn = async (url, init) => {
      calls.push({ url, init });
      if (url.endsWith("/System/Info/Public")) {
        return jsonResponse({ Id: "srv-1", ServerName: "My Jellyfin" });
      }
      if (url.endsWith("/Users/AuthenticateByName")) {
        return jsonResponse({
          AccessToken: "tok-abc",
          ServerId: "srv-1",
          User: { Id: "usr-1", Name: "Axel" },
        });
      }
      return jsonResponse({});
    };

    const client = new JellyfinClient({
      baseUrl: "https://media.jellyx.test/",
      deviceName: "Samsung TV",
      deviceId: "dev-123",
      version: "0.1.7",
      platformId: "tizen",
      fetchFn: fetchMock,
    });

    const info = await client.getPublicSystemInfo();
    expect(info.Id).toBe("srv-1");
    expect(calls[0]?.url).toBe("https://media.jellyx.test/System/Info/Public");
    const authHeaderBefore = (calls[0]?.init?.headers as Record<string, string>)[
      "X-Emby-Authorization"
    ];
    expect(authHeaderBefore).toBe(
      'MediaBrowser Client="Jellyx SmartTV", Device="Samsung TV", DeviceId="dev-123", Version="0.1.7"'
    );

    const auth = await client.authenticateByName("Axel", "secret");
    expect(auth.AccessToken).toBe("tok-abc");
    expect(client.getAccessToken()).toBe("tok-abc");
    expect(client.getUserId()).toBe("usr-1");

    await client.postCapabilities();
    const capCall = calls[2];
    const capHeaders = capCall?.init?.headers as Record<string, string>;
    expect(capHeaders["X-Emby-Authorization"]).toContain('Token="tok-abc"');
    expect(capHeaders["X-Emby-Token"]).toBe("tok-abc");
    const capBody = JSON.parse(String(capCall?.init?.body));
    expect(capBody.SupportedCommands).toEqual(
      expect.arrayContaining(["DisplayMessage", "PlayState"])
    );
  });

  it("supports Quick Connect flow", async () => {
    const fetchMock: HttpFetchFn = async (url, init) => {
      if (url.endsWith("/QuickConnect/Initiate") && init?.method === "POST") {
        return jsonResponse({ Authenticated: false, Secret: "sec-1", Code: "123456" });
      }
      if (url.includes("/QuickConnect/Connect?secret=sec-1")) {
        return jsonResponse({ Authenticated: true, Secret: "sec-1", Code: "123456" });
      }
      if (url.endsWith("/Users/AuthenticateWithQuickConnect")) {
        return jsonResponse({
          AccessToken: "qc-token",
          ServerId: "srv-1",
          User: { Id: "usr-2", Name: "TVUser" },
        });
      }
      return jsonResponse({}, 404);
    };

    const client = new JellyfinClient({
      baseUrl: "https://media.jellyx.test",
      deviceName: "LG TV",
      deviceId: "lg-1",
      fetchFn: fetchMock,
    });

    const initiated = await client.initiateQuickConnect();
    expect(initiated.Code).toBe("123456");

    const state = await client.getQuickConnectState("sec-1");
    expect(state.Authenticated).toBe(true);

    const auth = await client.authenticateWithQuickConnect("sec-1");
    expect(auth.AccessToken).toBe("qc-token");
    expect(client.getUserId()).toBe("usr-2");
  });

  it("builds RAM-aware image URLs with maxWidth, optional format, Backdrop/0, and DirectStream URLs", () => {
    const lowClient = new JellyfinClient({
      baseUrl: "https://media.jellyx.test",
      accessToken: "tok-1",
      userId: "usr-1",
      deviceName: "TV",
      deviceId: "d1",
      ramTier: "LOW",
    });
    expect(lowClient.getImageUrl("item-1", { tag: "t9" })).toBe(
      "https://media.jellyx.test/Items/item-1/Images/Primary?maxWidth=260&quality=80&tag=t9"
    );
    expect(lowClient.getImageUrl("item-1", { ramTier: "HIGH", format: "Webp" })).toBe(
      "https://media.jellyx.test/Items/item-1/Images/Primary?maxWidth=420&quality=90&format=Webp"
    );
    expect(lowClient.getImageUrl("item-1", { imageType: "Backdrop", fillWidth: 1280 })).toBe(
      "https://media.jellyx.test/Items/item-1/Images/Backdrop/0?maxWidth=1280&quality=80"
    );
    expect(lowClient.getImageUrl("item-1", { imageType: "Primary", maxWidth: 600, fillWidth: 300 })).toBe(
      "https://media.jellyx.test/Items/item-1/Images/Primary?maxWidth=600&quality=80"
    );
    expect(lowClient.getDirectStreamUrl("item-1", "src-1")).toBe(
      "https://media.jellyx.test/Videos/item-1/stream?Static=true&MediaSourceId=src-1&api_key=tok-1"
    );
  });

  it("sorts Live TV channels favorites-first and chunks EPG programs over a 12h window", async () => {
    const programCalls: string[] = [];
    const fixedNow = new Date("2026-11-13T20:00:00.000Z");

    const fetchMock: HttpFetchFn = async (url) => {
      if (url.includes("/LiveTv/Channels")) {
        const fixtureChannels = liveTvFixture.channelSortingCases[0]!.channels.map((ch) => ({
          Id: ch.id,
          Name: ch.name,
          Type: "TvChannel",
          ChannelNumber: ch.channelNumber,
          UserData: { IsFavorite: ch.isFavorite },
        }));
        return jsonResponse({ Items: fixtureChannels });
      }
      if (url.includes("/LiveTv/Programs")) {
        programCalls.push(url);
        return jsonResponse({
          Items: [
            {
              Id: "prog-1",
              Name: "News",
              ChannelId: "ch-1",
              StartDate: "2026-11-13T20:00:00.000Z",
              EndDate: "2026-11-13T21:00:00.000Z",
            },
          ],
        });
      }
      return jsonResponse({});
    };

    const client = new JellyfinClient({
      baseUrl: "https://media.jellyx.test",
      accessToken: "tok",
      userId: "usr-1",
      deviceName: "TV",
      deviceId: "d1",
      fetchFn: fetchMock,
      now: () => fixedNow,
    });

    const sortedChannels = await client.getLiveTvChannels();
    expect(sortedChannels.map((c) => c.Id)).toEqual(
      liveTvFixture.channelSortingCases[0]!.expectedOrder
    );

    const ids41 = Array.from({ length: 41 }, (_, idx) => `ch-${idx + 1}`);
    const programs = await client.getLiveTvPrograms({ channelIds: ids41 });
    expect(programCalls.length).toBe(2);
    expect(programs.length).toBe(2);
    expect(programCalls[0]).toContain("MinEndDate=2026-11-13T20%3A00%3A00.000Z");
    expect(programCalls[0]).toContain("MaxStartDate=2026-11-14T08%3A00%3A00.000Z");
  });

  it("aborts IntroSkipper timestamps after 3000 ms timeout and returns empty array", async () => {
    vi.useFakeTimers();

    const fetchMock: HttpFetchFn = (_url, init) =>
      new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () => {
          const abortErr = new Error("Aborted");
          abortErr.name = "AbortError";
          reject(abortErr);
        });
      });

    const client = new JellyfinClient({
      baseUrl: "https://media.jellyx.test",
      accessToken: "tok",
      userId: "usr-1",
      deviceName: "TV",
      deviceId: "d1",
      fetchFn: fetchMock,
    });

    const promise = client.getIntroSkipperTimestamps("ep-1");
    await vi.advanceTimersByTimeAsync(3000);
    const segments = await promise;
    expect(segments).toEqual([]);
  });

  it("parses official MediaSegments and IntroSkipper responses and sends platform DeviceProfile in getPlaybackInfo", async () => {
    let sentPlaybackBody: Record<string, unknown> | undefined;
    const fetchMock: HttpFetchFn = async (url, init) => {
      if (url.includes("/MediaSegments/")) {
        return jsonResponse({
          Items: [{ Type: "Intro", StartTicks: 150_000_000, EndTicks: 1_050_000_000 }],
        });
      }
      if (url.includes("/Episode/ep-2/IntroTimestamps")) {
        return jsonResponse({
          Introduction: { IntroStart: 42.5, IntroEnd: 132.0 },
          Credits: { IntroStart: 1320.0, IntroEnd: 1410.0 },
        });
      }
      if (url.includes("/Items/mov-1/PlaybackInfo")) {
        sentPlaybackBody = JSON.parse(String(init?.body));
        return jsonResponse({
          MediaSources: [{ Id: "src-1", Container: "mp4" }],
          PlaySessionId: "ps-1",
        });
      }
      if (url.includes("/PlayedItems/") || url.includes("/FavoriteItems/")) {
        return new Response(null, { status: 204 });
      }
      if (url.includes("/SyncPlay/")) {
        return url.endsWith("/List")
          ? jsonResponse([{ GroupId: "g1", GroupName: "Room", Participants: ["Axel"] }])
          : new Response(null, { status: 204 });
      }
      return jsonResponse({}, 404);
    };

    const client = new JellyfinClient({
      baseUrl: "https://media.jellyx.test",
      accessToken: "tok",
      userId: "usr-1",
      deviceName: "LG webOS",
      deviceId: "d1",
      platformId: "webos",
      capabilities: { supportsDolbyVision: true },
      fetchFn: fetchMock,
    });

    const official = await client.getMediaSegments("ep-1");
    expect(official).toEqual([
      { type: "INTRO", startMs: 15_000, endMs: 105_000, source: "official" },
    ]);

    const introSkipper = await client.getIntroSkipperTimestamps("ep-2");
    expect(introSkipper).toEqual([
      { type: "INTRO", startMs: 42_500, endMs: 132_000, source: "introSkipper" },
      { type: "OUTRO", startMs: 1_320_000, endMs: 1_410_000, source: "introSkipper" },
    ]);

    const pb = await client.getPlaybackInfo("mov-1");
    expect(pb.PlaySessionId).toBe("ps-1");
    const dp = sentPlaybackBody?.DeviceProfile as { Name: string };
    expect(dp.Name).toContain("webOS");

    await client.markPlayed("mov-1", true);
    await client.setFavorite("mov-1", false);

    const groups = await client.listSyncPlayGroups();
    expect(groups[0]?.GroupName).toBe("Room");
    await client.sendSyncPlayCommand({ command: "Seek", positionTicks: 5_000_000 });
  });

  it("covers library discovery, playback reporting, live stream close, and SyncPlay lifecycle", async () => {
    const requests: Array<{ method: string; url: string; body?: unknown }> = [];
    const fetchMock: HttpFetchFn = async (url, init) => {
      requests.push({
        method: init?.method ?? "GET",
        url,
        body: init?.body ? JSON.parse(String(init.body)) : undefined,
      });
      if (url.includes("/Items/Latest")) {
        return jsonResponse([{ Id: "latest-1", Name: "Latest Movie", Type: "Movie" }]);
      }
      if (
        url.includes("/Views") ||
        url.includes("/Items/Resume") ||
        url.includes("/Shows/NextUp") ||
        url.includes("/Genres") ||
        url.includes("/Studios") ||
        url.includes("/Seasons") ||
        url.includes("/Episodes") ||
        url.includes("/Similar") ||
        url.includes("/Users/usr-1/Items?")
      ) {
        return jsonResponse({ Items: [{ Id: "item-x", Name: "Item X", Type: "Movie" }] });
      }
      if (url.includes("/Users/usr-1/Items/item-99")) {
        return jsonResponse({ Id: "item-99", Name: "Single Item", Type: "Movie" });
      }
      return new Response(null, { status: 204 });
    };

    const client = new JellyfinClient({
      baseUrl: "https://media.jellyx.test",
      accessToken: "tok",
      userId: "usr-1",
      deviceName: "TV",
      deviceId: "d1",
      fetchFn: fetchMock,
    });

    expect((await client.getViews()).length).toBe(1);
    expect((await client.getResumeItems()).length).toBe(1);
    expect((await client.getNextUp({ seriesId: "ser-1" })).length).toBe(1);
    expect((await client.getLatestMedia("lib-1")).length).toBe(1);
    expect((await client.getGenres()).length).toBe(1);
    expect((await client.getStudios()).length).toBe(1);
    expect((await client.searchItems("matrix")).length).toBe(1);
    expect((await client.getItemsByFilter({ genres: ["Sci-Fi"], recursive: true })).length).toBe(1);
    expect((await client.getItem("item-99")).Name).toBe("Single Item");
    expect((await client.getSeasons("ser-1")).length).toBe(1);
    expect((await client.getEpisodes("ser-1", "sea-1")).length).toBe(1);
    expect((await client.getSimilarItems("item-99", 6)).length).toBe(1);

    await client.closeLiveStream("live-stream-1");
    await client.reportPlaybackStart({ ItemId: "item-99" });
    await client.reportPlaybackProgress({ ItemId: "item-99", PositionTicks: 10_000_000 });
    await client.reportPlaybackStopped({ ItemId: "item-99", PositionTicks: 20_000_000 });
    await client.createSyncPlayGroup("WatchParty");
    await client.joinSyncPlayGroup("grp-1");
    await client.leaveSyncPlayGroup();

    expect(requests.some((r) => r.url.includes("/LiveStreams/Close?liveStreamId=live-stream-1"))).toBe(true);
    expect(requests.some((r) => r.url.endsWith("/Sessions/Playing"))).toBe(true);
    expect(requests.some((r) => r.url.endsWith("/Sessions/Playing/Progress"))).toBe(true);
    expect(requests.some((r) => r.url.endsWith("/Sessions/Playing/Stopped"))).toBe(true);
    expect(requests.some((r) => r.url.endsWith("/SyncPlay/New"))).toBe(true);
    expect(requests.some((r) => r.url.endsWith("/SyncPlay/Join"))).toBe(true);
    expect(requests.some((r) => r.url.endsWith("/SyncPlay/Leave"))).toBe(true);
  });

  it("throws JellyfinHttpError on non-OK responses", async () => {
    const client = new JellyfinClient({
      baseUrl: "https://media.jellyx.test",
      userId: "usr-1",
      deviceName: "TV",
      deviceId: "d1",
      fetchFn: async () => new Response("Unauthorized", { status: 401, statusText: "Unauthorized" }),
    });

    await expect(client.getViews()).rejects.toBeInstanceOf(JellyfinHttpError);
  });

  it("invokes unauthorizedHandler on HTTP 401 and clears userId on setAuth(undefined)", async () => {
    const onUnauthorized = vi.fn();
    const client = new JellyfinClient({
      baseUrl: "https://media.jellyx.test",
      accessToken: "tok-expired",
      userId: "usr-1",
      deviceName: "TV",
      deviceId: "d1",
      fetchFn: async () => new Response("Expired", { status: 401, statusText: "Unauthorized" }),
    });
    client.setUnauthorizedHandler(onUnauthorized);

    await expect(client.getViews()).rejects.toBeInstanceOf(JellyfinHttpError);
    expect(onUnauthorized).toHaveBeenCalledTimes(1);
    expect(onUnauthorized.mock.calls[0]?.[0]).toBeInstanceOf(JellyfinHttpError);
    expect(onUnauthorized.mock.calls[0]?.[0]?.status).toBe(401);

    client.setAuth(undefined);
    expect(client.getAccessToken()).toBeUndefined();
    expect(client.getUserId()).toBeUndefined();
  });

  it("does not invoke unauthorizedHandler on wrong-password 401 during authenticateByName", async () => {
    const onUnauthorized = vi.fn();
    const client = new JellyfinClient({
      baseUrl: "https://media.jellyx.test",
      deviceName: "TV",
      deviceId: "d1",
      fetchFn: async () =>
        new Response("Invalid username or password", {
          status: 401,
          statusText: "Unauthorized",
        }),
    });
    client.setUnauthorizedHandler(onUnauthorized);

    await expect(client.authenticateByName("Axel", "wrong-pass")).rejects.toBeInstanceOf(
      JellyfinHttpError
    );
    expect(onUnauthorized).not.toHaveBeenCalled();
  });

  it("supports Ola 2 methods: getSuggestions, getFavoriteItems, getPerson, getPersonItems, getLiveTvChannel, and paginated getStudios", async () => {
    const studioCalls: string[] = [];
    const requestedUrls: string[] = [];

    const fetchMock: HttpFetchFn = async (url) => {
      requestedUrls.push(url);
      if (url.includes("/Users/usr-1/Suggestions")) {
        return jsonResponse({ Items: [{ Id: "sug-1", Name: "Suggested Movie", Type: "Movie" }] });
      }
      if (url.includes("/Users/usr-1/Items/person-42")) {
        return jsonResponse({ Id: "person-42", Name: "Keanu Reeves", Type: "Person" });
      }
      if (url.includes("/Users/usr-1/Items?")) {
        if (url.includes("Filters=IsFavorite")) {
          return jsonResponse({ Items: [{ Id: "fav-1", Name: "Favorite Series", Type: "Series" }] });
        }
        if (url.includes("PersonIds=person-42")) {
          return jsonResponse({ Items: [{ Id: "mov-matrix", Name: "The Matrix", Type: "Movie" }] });
        }
      }
      if (url.includes("/LiveTv/Channels/ch-77")) {
        return jsonResponse({
          Id: "ch-77",
          Name: "Channel 77",
          Type: "TvChannel",
          ChannelNumber: "77",
        });
      }
      if (url.includes("/Studios")) {
        studioCalls.push(url);
        if (url.includes("StartIndex=0")) {
          return jsonResponse({
            Items: [
              { Id: "st-1", Name: "Netflix", Type: "Studio" },
              { Id: "st-2", Name: "HBO", Type: "Studio" },
            ],
            TotalRecordCount: 3,
          });
        }
        if (url.includes("StartIndex=2")) {
          return jsonResponse({
            Items: [{ Id: "st-3", Name: "Disney+", Type: "Studio" }],
            TotalRecordCount: 3,
          });
        }
        if (url.includes("StartIndex=10")) {
          return jsonResponse({
            Items: [{ Id: "st-single", Name: "Single Page", Type: "Studio" }],
            TotalRecordCount: 20,
          });
        }
      }
      return jsonResponse({}, 404);
    };

    const client = new JellyfinClient({
      baseUrl: "https://media.jellyx.test",
      accessToken: "tok",
      userId: "usr-1",
      deviceName: "TV",
      deviceId: "d1",
      fetchFn: fetchMock,
    });

    const suggestions = await client.getSuggestions({ limit: 6 });
    expect(suggestions.map((s) => s.Id)).toEqual(["sug-1"]);
    expect(requestedUrls.some((u) => u.includes("/Users/usr-1/Suggestions?Limit=6"))).toBe(true);

    const favorites = await client.getFavoriteItems();
    expect(favorites.map((f) => f.Id)).toEqual(["fav-1"]);

    const person = await client.getPerson("person-42");
    expect(person.Name).toBe("Keanu Reeves");

    const personItems = await client.getPersonItems("person-42");
    expect(personItems.map((i) => i.Id)).toEqual(["mov-matrix"]);

    const channel = await client.getLiveTvChannel("ch-77");
    expect(channel.Id).toBe("ch-77");
    expect(channel.ChannelNumber).toBe("77");

    const allStudios = await client.getStudios();
    expect(allStudios.map((s) => s.Id)).toEqual(["st-1", "st-2", "st-3"]);
    expect(studioCalls).toHaveLength(2);

    const singlePageStudios = await client.getStudios({ startIndex: 10, limit: 5 });
    expect(singlePageStudios.map((s) => s.Id)).toEqual(["st-single"]);
  });

  it("includes ProviderIds by default in getItemsByFilter and fetches query filters with Legacy fallback", async () => {
    const urls: string[] = [];
    let failPrimaryFilters = false;
    const fetchMock: HttpFetchFn = async (url) => {
      urls.push(url);
      if (url.includes("/Items/Filters/Legacy")) {
        return jsonResponse({ Genres: ["Action"], Years: [2024] });
      }
      if (url.includes("/Items/Filters")) {
        if (failPrimaryFilters) {
          return new Response("Not Found", { status: 404, statusText: "Not Found" });
        }
        return jsonResponse({
          Genres: ["Sci-Fi", "Drama"],
          Tags: ["4K"],
          OfficialRatings: ["PG-13"],
          Years: [2025, 2026],
        });
      }
      return jsonResponse({ Items: [] });
    };

    const client = new JellyfinClient({
      baseUrl: "https://media.jellyx.test",
      accessToken: "tok",
      userId: "usr-1",
      deviceName: "TV",
      deviceId: "d1",
      fetchFn: fetchMock,
    });

    await client.getItemsByFilter({ genres: ["Sci-Fi"], recursive: true });
    expect(urls[0]).toContain("Fields=ProviderIds");

    await client.getItemsByFilter({ fields: ["Overview"], recursive: true });
    expect(urls[1]).toContain("Fields=Overview%2CProviderIds");

    const primaryFilters = await client.getQueryFilters("lib-movies");
    expect(primaryFilters.Genres).toEqual(["Sci-Fi", "Drama"]);
    expect(urls[2]).toContain("/Items/Filters?UserId=usr-1&ParentId=lib-movies");

    failPrimaryFilters = true;
    const legacyFilters = await client.getQueryFilters("lib-movies");
    expect(legacyFilters.Genres).toEqual(["Action"]);
    expect(legacyFilters.Years).toEqual([2024]);
  });
});
