import { createDeterministicOfflineServerId } from "@jellyx/core";
import { describe, expect, it } from "vitest";
import { JellyfinClient } from "../jellyfinClient";
import {
  MemoryKeyValueStore,
  SetupRepository,
} from "../setupRepository";
import type { HttpFetchFn } from "../types";

function jsonResponse(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

describe("SetupRepository", () => {
  it("fails over from primary URL to secondary URL during auto-seeding", async () => {
    const fetchMock: HttpFetchFn = async (url) => {
      if (url.startsWith("https://primary.jellyx.test")) {
        throw new Error("Connection refused");
      }
      if (url.startsWith("https://fallback.jellyx.test/System/Info/Public")) {
        return jsonResponse({ Id: "real-srv-2", ServerName: "Jellyx Secondary" });
      }
      return jsonResponse({}, 404);
    };

    const client = new JellyfinClient({
      deviceName: "TV",
      deviceId: "d1",
      fetchFn: fetchMock,
    });
    const store = new MemoryKeyValueStore();
    const repo = new SetupRepository(client, store, {
      defaultServerUrl: "https://primary.jellyx.test",
      fallbackServerUrl: "https://fallback.jellyx.test",
      defaultServerName: "Jellyx.tv",
    });

    const seeded = await repo.seedDefaultServer();
    expect(seeded).toBe(true);

    const current = await repo.getCurrentServer();
    expect(current).toEqual({
      serverId: "real-srv-2",
      name: "Jellyx Secondary",
      addresses: ["https://primary.jellyx.test", "https://fallback.jellyx.test"],
      activeAddress: "https://fallback.jellyx.test",
      isOfflinePlaceholder: false,
    });
    expect(client.getBaseUrl()).toBe("https://fallback.jellyx.test");

    // Subsequent seedDefaultServer is a no-op
    expect(await repo.seedDefaultServer()).toBe(false);
  });

  it("creates deterministic UUIDv3 placeholder via @jellyx/core when all seeded URLs fail and reconciles serverId on login", async () => {
    let serverOnline = false;

    const fetchMock: HttpFetchFn = async (url) => {
      if (!serverOnline) {
        throw new Error("Offline");
      }
      if (url.endsWith("/Users/AuthenticateByName")) {
        return jsonResponse({
          AccessToken: "tok-live",
          ServerId: "real-server-uuid-999",
          User: { Id: "user-1", Name: "Axel" },
        });
      }
      if (url.endsWith("/System/Info/Public")) {
        return jsonResponse({ Id: "real-server-uuid-999", ServerName: "Home Jellyfin" });
      }
      return jsonResponse({}, 404);
    };

    const client = new JellyfinClient({
      deviceName: "TV",
      deviceId: "d1",
      fetchFn: fetchMock,
    });
    const store = new MemoryKeyValueStore();
    const repo = new SetupRepository(client, store, {
      defaultServerUrl: "https://primary.jellyx.test",
      fallbackServerUrl: "https://fallback.jellyx.test",
      defaultServerName: "Jellyx.tv",
    });

    const seeded = await repo.seedDefaultServer();
    expect(seeded).toBe(true);

    const expectedPlaceholderId = createDeterministicOfflineServerId("https://primary.jellyx.test");
    expect(expectedPlaceholderId).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-3[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/
    );
    expect(createDeterministicOfflineServerId("https://primary.jellyx.test/")).toBe(
      expectedPlaceholderId
    );

    const placeholderServer = await repo.getCurrentServer();
    expect(placeholderServer?.serverId).toBe(expectedPlaceholderId);
    expect(placeholderServer?.isOfflinePlaceholder).toBe(true);
    expect(placeholderServer?.addresses).toEqual([
      "https://primary.jellyx.test",
      "https://fallback.jellyx.test",
    ]);

    // Server comes online and user logs in -> reconciles serverId to real-server-uuid-999
    serverOnline = true;
    const reconciled = await repo.login("Axel", "pass");
    expect(reconciled.serverId).toBe("real-server-uuid-999");
    expect(reconciled.isOfflinePlaceholder).toBe(false);
    expect(reconciled.addresses).toEqual([
      "https://primary.jellyx.test",
      "https://fallback.jellyx.test",
    ]);
    expect(reconciled.user).toEqual({
      id: "user-1",
      name: "Axel",
      accessToken: "tok-live",
    });

    const servers = await repo.getServers();
    expect(servers).toHaveLength(1);
    expect(servers[0]?.serverId).toBe("real-server-uuid-999");
    expect(await repo.getCurrentServerId()).toBe("real-server-uuid-999");
  });

  it("clearUserCredentials() purges persisted user token while preserving server record and failover addresses", async () => {
    const fetchMock: HttpFetchFn = async (url) => {
      if (url.endsWith("/System/Info/Public")) {
        return jsonResponse({ Id: "srv-keep", ServerName: "Jellyx Server" });
      }
      if (url.endsWith("/Users/AuthenticateByName")) {
        return jsonResponse({
          AccessToken: "tok-secret",
          ServerId: "srv-keep",
          User: { Id: "usr-1", Name: "Axel" },
        });
      }
      return jsonResponse({}, 404);
    };

    const client = new JellyfinClient({
      deviceName: "TV",
      deviceId: "d1",
      fetchFn: fetchMock,
    });
    const store = new MemoryKeyValueStore();
    const repo = new SetupRepository(client, store);

    await repo.addServer(["https://srv.jellyx.test", "http://192.168.1.50:8096"]);
    await repo.login("Axel", "pass");
    expect((await repo.getCurrentServer())?.user?.accessToken).toBe("tok-secret");
    expect(client.getAccessToken()).toBe("tok-secret");

    await repo.clearUserCredentials();

    const after = await repo.getCurrentServer();
    expect(after).toEqual({
      serverId: "srv-keep",
      name: "Jellyx Server",
      addresses: ["https://srv.jellyx.test", "http://192.168.1.50:8096"],
      activeAddress: "https://srv.jellyx.test",
      isOfflinePlaceholder: false,
    });
    expect(after?.user).toBeUndefined();
    expect(client.getAccessToken()).toBeUndefined();
    expect(client.getUserId()).toBeUndefined();
    expect(client.getBaseUrl()).toBe("https://srv.jellyx.test");
  });
});
