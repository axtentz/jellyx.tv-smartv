import { describe, expect, it } from "vitest";
import { RATINGS_CACHE_TTL_MS, RatingsRepository } from "../ratingsRepository";
import { MemoryKeyValueStore } from "../setupRepository";
import type { HttpFetchFn } from "../types";

function jsonResponse(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

describe("RatingsRepository", () => {
  it("extracts native ratings synchronously (0 ms)", () => {
    const repo = new RatingsRepository();
    expect(repo.extractNativeRatings(8.3, 92)).toEqual({
      imdbRating: 8.3,
      tmdbPercentage: null,
      rtCriticPercentage: 92,
      rtCriticStatus: "FRESH",
      rtAudiencePercentage: null,
    });

    expect(repo.extractNativeRatings(5.1, 42)).toEqual({
      imdbRating: 5.1,
      tmdbPercentage: null,
      rtCriticPercentage: 42,
      rtCriticStatus: "ROTTEN",
      rtAudiencePercentage: null,
    });
  });

  it("queries OCI micro-proxy and caches ratings with a 7-day TTL", async () => {
    let nowMs = 1_700_000_000_000;
    let fetchCount = 0;
    const requestedUrls: string[] = [];

    const fetchMock: HttpFetchFn = async (url) => {
      fetchCount += 1;
      requestedUrls.push(url);
      return jsonResponse({
        imdbRating: 8.7,
        tmdbPercentage: 86,
        rtCriticPercentage: 94,
        rtAudiencePercentage: 91,
      });
    };

    const store = new MemoryKeyValueStore();
    const repo = new RatingsRepository({
      store,
      ratingsProxyUrl: "https://oci-proxy.jellyx.test/ratings",
      omdbApiKey: "should-not-be-used-when-proxy-set",
      fetchFn: fetchMock,
      clockMs: () => nowMs,
    });

    const first = await repo.getEnrichedRatings({
      itemId: "movie-1",
      communityRating: 8.0,
      criticRating: 80,
      providerIds: { Imdb: "tt0133093", Tmdb: "603" },
    });

    expect(fetchCount).toBe(1);
    expect(requestedUrls[0]).toBe(
      "https://oci-proxy.jellyx.test/ratings?type=movie&imdbId=tt0133093&tmdbId=603"
    );
    expect(first).toEqual({
      imdbRating: 8.7,
      tmdbPercentage: 86,
      rtCriticPercentage: 94,
      rtCriticStatus: "FRESH",
      rtAudiencePercentage: 91,
    });

    // Within 7-day TTL -> served from cache without network call
    nowMs += RATINGS_CACHE_TTL_MS - 1000;
    const cached = await repo.getEnrichedRatings({
      itemId: "movie-1",
      communityRating: 8.0,
      criticRating: 80,
      providerIds: { Imdb: "tt0133093", Tmdb: "603" },
    });
    expect(fetchCount).toBe(1);
    expect(cached).toEqual(first);

    // Past 7-day TTL -> re-fetches from proxy
    nowMs += 2000;
    const refreshed = await repo.getEnrichedRatings({
      itemId: "movie-1",
      communityRating: 8.0,
      criticRating: 80,
      providerIds: { Imdb: "tt0133093", Tmdb: "603" },
    });
    expect(fetchCount).toBe(2);
    expect(refreshed.rtCriticPercentage).toBe(94);
  });

  it("supports direct OMDb, MDBList, and TMDb queries when local keys exist", async () => {
    const fetchMock: HttpFetchFn = async (url) => {
      if (url.includes("omdbapi.com")) {
        return jsonResponse({
          Response: "True",
          imdbRating: "8.4",
          Ratings: [{ Source: "Rotten Tomatoes", Value: "88%" }],
        });
      }
      if (url.includes("mdblist.com")) {
        return jsonResponse({
          ratings: [{ source: "tomatoesaudience", value: 90 }],
        });
      }
      if (url.includes("api.themoviedb.org/3/tv/1396")) {
        return jsonResponse({ vote_average: 8.9 });
      }
      return jsonResponse({}, 404);
    };

    const repo = new RatingsRepository({
      store: new MemoryKeyValueStore(),
      omdbApiKey: "omdb-k",
      mdblistApiKey: "mdb-k",
      tmdbApiKey: "tmdb-k",
      fetchFn: fetchMock,
    });

    const summary = await repo.getEnrichedRatings({
      itemId: "show-1",
      providerIds: { Imdb: "tt0903747", Tmdb: "1396" },
      isSeries: true,
    });

    expect(summary).toEqual({
      imdbRating: 8.4,
      tmdbPercentage: 89,
      rtCriticPercentage: 88,
      rtCriticStatus: "FRESH",
      rtAudiencePercentage: 90,
    });
  });

  it("falls back to direct API keys when ratingsProxyUrl fails or returns null", async () => {
    let proxyMode: "error" | "null" = "error";
    const requestedUrls: string[] = [];

    const fetchMock: HttpFetchFn = async (url) => {
      requestedUrls.push(url);
      if (url.includes("oci-proxy.jellyx.test")) {
        if (proxyMode === "error") {
          return new Response("Internal Server Error", { status: 500 });
        }
        return jsonResponse(null, 200);
      }
      if (url.includes("omdbapi.com")) {
        return jsonResponse({
          Response: "True",
          imdbRating: "8.2",
          Ratings: [{ Source: "Rotten Tomatoes", Value: "91%" }],
        });
      }
      if (url.includes("mdblist.com")) {
        return jsonResponse({
          ratings: [{ source: "tomatoesaudience", value: 85 }],
        });
      }
      if (url.includes("api.themoviedb.org/3/movie/603")) {
        return jsonResponse({ vote_average: 8.7 });
      }
      return jsonResponse({}, 404);
    };

    const repo = new RatingsRepository({
      store: new MemoryKeyValueStore(),
      ratingsProxyUrl: "https://oci-proxy.jellyx.test/ratings",
      omdbApiKey: "omdb-k",
      mdblistApiKey: "mdb-k",
      tmdbApiKey: "tmdb-k",
      fetchFn: fetchMock,
    });

    // Case 1: proxy HTTP 500 -> falls back to direct APIs
    const fromErrorFallback = await repo.getEnrichedRatings({
      itemId: "mov-fallback-err",
      providerIds: { Imdb: "tt0133093", Tmdb: "603" },
    });
    expect(fromErrorFallback).toEqual({
      imdbRating: 8.2,
      tmdbPercentage: 87,
      rtCriticPercentage: 91,
      rtCriticStatus: "FRESH",
      rtAudiencePercentage: 85,
    });
    expect(requestedUrls.some((u) => u.includes("omdbapi.com"))).toBe(true);

    // Case 2: proxy returns JSON null -> falls back to direct APIs
    requestedUrls.length = 0;
    proxyMode = "null";
    const fromNullFallback = await repo.getEnrichedRatings({
      itemId: "mov-fallback-null",
      providerIds: { Imdb: "tt0133093", Tmdb: "603" },
    });
    expect(fromNullFallback).toEqual({
      imdbRating: 8.2,
      tmdbPercentage: 87,
      rtCriticPercentage: 91,
      rtCriticStatus: "FRESH",
      rtAudiencePercentage: 85,
    });
    expect(requestedUrls.some((u) => u.includes("omdbapi.com"))).toBe(true);
  });
});
