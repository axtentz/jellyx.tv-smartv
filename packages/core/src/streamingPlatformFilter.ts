export interface StreamingPlatformSpec {
  readonly id: string;
  readonly displayLabel: string;
  readonly queryAliases: readonly string[];
  readonly exactStudioNames: readonly string[];
  readonly studioContainsTokens: readonly string[];
  readonly excludedStudioTokens: readonly string[];
  readonly tagNames: readonly string[];
  readonly extraContainsPhrases?: readonly string[];
}

export type ServerStudioEntry =
  | { id: string; name: string }
  | readonly [string, string];

export type ServerContainerEntry = ServerStudioEntry;

export interface PlatformAggregationSources<T> {
  readonly studioItems?: readonly T[];
  readonly tagItems?: readonly T[];
  readonly boxSetItems?: readonly T[];
  readonly userViewItems?: readonly T[];
  readonly searchTermItems?: readonly T[];
}

export interface PlatformAggregatableItem {
  readonly Id?: string;
  readonly id?: string;
  readonly Name?: string;
  readonly name?: string;
}

const netflixSpec: StreamingPlatformSpec = {
  id: 'netflix',
  displayLabel: 'Netflix',
  queryAliases: ['netflix'],
  exactStudioNames: [
    'Netflix',
    'Netflix Animation',
    'Netflix Studios',
    'Netflix International Pictures',
    'Netflix Kids & Family',
    'Netflix Documentary Films',
    'Netflix Original',
  ],
  studioContainsTokens: ['netflix'],
  excludedStudioTokens: [],
  tagNames: ['Netflix', 'netflix'],
};

const primeSpec: StreamingPlatformSpec = {
  id: 'prime',
  displayLabel: 'Prime Video',
  queryAliases: [
    'prime',
    'prime video',
    'amazon',
    'amazon prime',
    'amazon prime video',
  ],
  exactStudioNames: [
    'Prime Video',
    'Amazon',
    'Amazon Studios',
    'Amazon MGM Studios',
    'Amazon Prime Video',
    'Amazon Content Services',
    'Amazon Freevee',
    'Freevee',
    'Metro-Goldwyn-Mayer',
    'MGM',
    'MGM Television',
    'MGM+',
  ],
  studioContainsTokens: ['amazon', 'prime video', 'freevee', 'metro-goldwyn-mayer'],
  excludedStudioTokens: [],
  tagNames: ['Prime Video', 'Amazon Prime Video', 'Amazon', 'prime video'],
};

const hboSpec: StreamingPlatformSpec = {
  id: 'hbo',
  displayLabel: 'HBO / Max',
  queryAliases: ['hbo', 'max', 'hbo max', 'hbo / max'],
  exactStudioNames: [
    'HBO',
    'Max',
    'HBO Max',
    'HBO Films',
    'HBO Entertainment',
    'HBO Documentary Films',
    'HBO Original',
    'HBO Originals',
    'Cinemax',
    'Warner Bros.',
    'Warner Bros. Pictures',
    'Warner Bros. Television',
    'Warner Bros. Animation',
    'Warner Horizon Television',
    'Warner Bros. Discovery',
    'New Line Cinema',
    'DC Studios',
    'DC Films',
    'DC Entertainment',
    'Adult Swim',
    'Cartoon Network',
    'Cartoon Network Studios',
    'Turner Entertainment',
    'Castle Rock Entertainment',
  ],
  // Do not add bare "max" here so names like "Mad Max" or "Miramax" never false-match.
  studioContainsTokens: [
    'hbo',
    'warner bros',
    'new line cinema',
    'dc studios',
    'dc films',
    'dc entertainment',
    'adult swim',
    'cartoon network',
    'cinemax',
  ],
  excludedStudioTokens: [],
  tagNames: ['HBO', 'HBO Max', 'Max', 'hbo', 'max'],
};

const disneySpec: StreamingPlatformSpec = {
  id: 'disney',
  displayLabel: 'Disney+',
  queryAliases: ['disney', 'disney+', 'disney plus'],
  exactStudioNames: [
    'Disney+',
    'Disney',
    'Walt Disney Pictures',
    'Walt Disney Animation Studios',
    'Walt Disney Productions',
    'Walt Disney Television',
    'Walt Disney Television Animation',
    'Walt Disney Studios',
    'Walt Disney Studios Motion Pictures',
    'Disney Television Animation',
    'Disney Channel',
    'Disney Junior',
    'Disney XD',
    'Disneynature',
    'Pixar',
    'Pixar Animation Studios',
    'Marvel Studios',
    'Marvel Entertainment',
    'Marvel Television',
    'Marvel Animation',
    'Lucasfilm',
    'Lucasfilm Ltd.',
    'Lucasfilm Animation',
    '20th Century Studios',
    '20th Century Fox',
    'Twentieth Century Fox',
    'Twentieth Century Fox Film Corporation',
    '20th Television',
    'Searchlight Pictures',
    'Fox Searchlight Pictures',
    'Blue Sky Studios',
    'National Geographic',
    'ABC Signature',
    'Touchstone Pictures',
    'Hollywood Pictures',
    'Star+',
    'Star Originals',
    'FX',
    'FX Productions',
    'Hulu',
  ],
  studioContainsTokens: [
    'disney',
    'pixar',
    'marvel',
    'lucasfilm',
    '20th century',
    'twentieth century',
    'searchlight pictures',
    'national geographic',
    'blue sky studios',
  ],
  excludedStudioTokens: [],
  tagNames: ['Disney+', 'Disney', 'disney+', 'disney', 'Star+'],
};

const paramountSpec: StreamingPlatformSpec = {
  id: 'paramount',
  displayLabel: 'Paramount+',
  queryAliases: ['paramount', 'paramount+', 'paramount plus'],
  exactStudioNames: [
    'Paramount+',
    'Paramount',
    'Paramount Pictures',
    'Paramount Television',
    'Paramount Television Studios',
    'Paramount Animation',
    'Paramount Network',
    'Paramount Players',
    'Paramount Vantage',
    'CBS',
    'CBS Studios',
    'CBS Television Studios',
    'CBS Films',
    'Showtime',
    'Showtime Networks',
    'Nickelodeon',
    'Nickelodeon Movies',
    'Nickelodeon Animation Studio',
    'Nick Jr.',
    'MTV',
    'MTV Entertainment Studios',
    'MTV Films',
    'Comedy Central',
    'BET',
    'BET+',
    'Smithsonian Channel',
    'Republic Pictures',
  ],
  studioContainsTokens: [
    'paramount',
    'showtime',
    'nickelodeon',
    'comedy central',
    'cbs studios',
    'cbs television',
    'mtv entertainment',
  ],
  excludedStudioTokens: [],
  tagNames: ['Paramount+', 'Paramount', 'paramount+', 'paramount'],
};

const appleSpec: StreamingPlatformSpec = {
  id: 'apple',
  displayLabel: 'Apple TV+',
  queryAliases: ['apple', 'apple tv', 'apple tv+', 'apple tv plus'],
  exactStudioNames: [
    'Apple TV+',
    'Apple TV',
    'Apple',
    'Apple Studios',
    'Apple Original Films',
    'Apple Originals',
  ],
  studioContainsTokens: ['apple tv', 'apple studios', 'apple original'],
  excludedStudioTokens: [],
  tagNames: ['Apple TV+', 'Apple TV', 'apple tv+'],
};

const ALL_SPECS: readonly StreamingPlatformSpec[] = [
  netflixSpec,
  primeSpec,
  hboSpec,
  disneySpec,
  paramountSpec,
  appleSpec,
];

function normalize(value: string): string {
  return value.trim().toLowerCase().replace(/\s+/g, ' ');
}

function isAsciiOrUnicodeLetterOrDigit(ch: string): boolean {
  return /^[a-z0-9\u00C0-\u024F\u1E00-\u1EFF]$/i.test(ch);
}

const AMBIGUOUS_SINGLE_WORD_TOKENS: ReadonlySet<string> = new Set([
  'max',
  'amazon',
  'apple',
  'prime',
]);

const EXTRA_PLATFORM_CONTAINS_PHRASES: Readonly<Record<string, readonly string[]>> = {
  prime: [
    'amazon original',
    'amazon originals',
    'amazon studios',
    'amazon mgm',
    'prime original',
    'prime originals',
  ],
  apple: ['apple originals'],
};

function matchesPlatformTokenizedName(
  spec: StreamingPlatformSpec,
  rawName: string,
): boolean {
  const normalized = normalize(rawName);
  if (normalized.length === 0) return false;
  if (
    spec.excludedStudioTokens.some(
      (token) => normalized.indexOf(normalize(token)) >= 0,
    )
  ) {
    return false;
  }

  const exactMatch =
    normalize(spec.displayLabel) === normalized ||
    spec.tagNames.some((tag) => normalize(tag) === normalized) ||
    spec.queryAliases.some((alias) => normalize(alias) === normalized) ||
    spec.exactStudioNames.some((exact) => normalize(exact) === normalized);
  if (exactMatch) return true;

  const wholePhraseTokens = new Set<string>();
  for (let i = 0; i < spec.studioContainsTokens.length; i += 1) {
    const token = normalize(spec.studioContainsTokens[i]!);
    if (token.length > 0 && !AMBIGUOUS_SINGLE_WORD_TOKENS.has(token)) {
      wholePhraseTokens.add(token);
    }
  }
  for (let i = 0; i < spec.queryAliases.length; i += 1) {
    const alias = normalize(spec.queryAliases[i]!);
    if (alias.length >= 4 && !AMBIGUOUS_SINGLE_WORD_TOKENS.has(alias)) {
      wholePhraseTokens.add(alias);
    }
  }
  const extraPhrases =
    spec.extraContainsPhrases ?? EXTRA_PLATFORM_CONTAINS_PHRASES[spec.id] ?? [];
  for (let i = 0; i < extraPhrases.length; i += 1) {
    const phrase = normalize(extraPhrases[i]!);
    if (phrase.length > 0) {
      wholePhraseTokens.add(phrase);
    }
  }

  let matched = false;
  wholePhraseTokens.forEach((token) => {
    if (!matched && containsWholePhrase(normalized, token)) {
      matched = true;
    }
  });
  return matched;
}

function readEntryPair(entry: ServerStudioEntry): { id: string; name: string } {
  if (Array.isArray(entry)) {
    return { id: String(entry[0] ?? ''), name: String(entry[1] ?? '') };
  }
  const obj = entry as { id: string; name: string };
  return { id: obj.id, name: obj.name };
}

function readItemId(item: PlatformAggregatableItem): string {
  return item.Id ?? item.id ?? '';
}

function readItemName(item: PlatformAggregatableItem): string {
  return item.Name ?? item.name ?? '';
}

/**
 * Checks if `needle` appears in `haystack` bounded by non-alphanumeric characters.
 */
export function containsWholePhrase(haystack: string, needle: string): boolean {
  if (needle.length === 0) return false;
  let startIndex = 0;
  while (true) {
    const idx = haystack.indexOf(needle, startIndex);
    if (idx < 0) return false;
    const prevChar = idx === 0 ? '' : haystack.charAt(idx - 1);
    const leftOk = idx === 0 || !isAsciiOrUnicodeLetterOrDigit(prevChar);
    const endIdx = idx + needle.length;
    const nextChar = endIdx === haystack.length ? '' : haystack.charAt(endIdx);
    const rightOk =
      endIdx === haystack.length || !isAsciiOrUnicodeLetterOrDigit(nextChar);
    if (leftOk && rightOk) return true;
    startIndex = idx + 1;
  }
}

export const StreamingPlatformCatalog = {
  netflix: netflixSpec,
  prime: primeSpec,
  hbo: hboSpec,
  disney: disneySpec,
  paramount: paramountSpec,
  apple: appleSpec,
  allSpecs: ALL_SPECS,

  findById(id: string): StreamingPlatformSpec | null {
    const normalized = normalize(id);
    if (normalized.length === 0) return null;
    return ALL_SPECS.find((spec) => normalize(spec.id) === normalized) ?? null;
  },

  findByQuery(query: string): StreamingPlatformSpec | null {
    const normalized = normalize(query);
    if (normalized.length === 0) return null;
    return (
      ALL_SPECS.find((spec) =>
        spec.queryAliases.some((alias) => normalize(alias) === normalized),
      ) ?? null
    );
  },

  matchesStudioName(spec: StreamingPlatformSpec, studioName: string): boolean {
    const normalized = normalize(studioName);
    if (normalized.length === 0) return false;
    if (
      spec.excludedStudioTokens.some(
        (token) => normalized.indexOf(normalize(token)) >= 0,
      )
    ) {
      return false;
    }
    if (
      spec.exactStudioNames.some((exact) => normalize(exact) === normalized)
    ) {
      return true;
    }
    return spec.studioContainsTokens.some((token) =>
      containsWholePhrase(normalized, normalize(token)),
    );
  },

  matchStudioIds(
    spec: StreamingPlatformSpec,
    serverStudios: readonly ServerStudioEntry[],
  ): string[] {
    const seen = new Set<string>();
    const ids: string[] = [];
    for (let i = 0; i < serverStudios.length; i += 1) {
      const entry = serverStudios[i]!;
      const { id, name } = readEntryPair(entry);
      if (id && StreamingPlatformCatalog.matchesStudioName(spec, name) && !seen.has(id)) {
        seen.add(id);
        ids.push(id);
      }
    }
    return ids;
  },

  matchTagNames(
    spec: StreamingPlatformSpec,
    serverTags: readonly string[],
  ): string[] {
    const seen = new Set<string>();
    const matched: string[] = [];
    for (let i = 0; i < serverTags.length; i += 1) {
      const tag = serverTags[i];
      if (tag && matchesPlatformTokenizedName(spec, tag) && !seen.has(tag)) {
        seen.add(tag);
        matched.push(tag);
      }
    }
    return matched;
  },

  matchesContainerName(spec: StreamingPlatformSpec, containerName: string): boolean {
    return matchesPlatformTokenizedName(spec, containerName);
  },

  matchContainerIds(
    spec: StreamingPlatformSpec,
    containers: readonly ServerContainerEntry[],
  ): string[] {
    const seen = new Set<string>();
    const ids: string[] = [];
    for (let i = 0; i < containers.length; i += 1) {
      const entry = containers[i]!;
      const { id, name } = readEntryPair(entry);
      if (id && matchesPlatformTokenizedName(spec, name) && !seen.has(id)) {
        seen.add(id);
        ids.push(id);
      }
    }
    return ids;
  },

  getTagQueryCandidates(spec: StreamingPlatformSpec): string[] {
    const seen = new Set<string>();
    const candidates: string[] = [];
    const extra =
      spec.extraContainsPhrases ?? EXTRA_PLATFORM_CONTAINS_PHRASES[spec.id] ?? [];
    const rawList = [...spec.tagNames, spec.displayLabel, ...extra];
    for (let i = 0; i < rawList.length; i += 1) {
      const tag = rawList[i]?.trim();
      if (tag && !seen.has(tag)) {
        seen.add(tag);
        candidates.push(tag);
      }
    }
    return candidates;
  },

  aggregatePlatformItems<T extends PlatformAggregatableItem>(
    sources: PlatformAggregationSources<T> | readonly (readonly T[])[],
  ): T[] {
    const lists: readonly (readonly T[])[] = Array.isArray(sources)
      ? sources
      : [
          (sources as PlatformAggregationSources<T>).studioItems ?? [],
          (sources as PlatformAggregationSources<T>).tagItems ?? [],
          (sources as PlatformAggregationSources<T>).boxSetItems ?? [],
          (sources as PlatformAggregationSources<T>).userViewItems ?? [],
          (sources as PlatformAggregationSources<T>).searchTermItems ?? [],
        ];

    const seen = new Set<string>();
    const merged: T[] = [];
    for (let i = 0; i < lists.length; i += 1) {
      const list = lists[i];
      if (!list) continue;
      for (let j = 0; j < list.length; j += 1) {
        const item = list[j];
        if (!item) continue;
        const id = readItemId(item);
        if (!id || seen.has(id)) continue;
        seen.add(id);
        merged.push(item);
      }
    }

    merged.sort((a, b) =>
      readItemName(a)
        .toLowerCase()
        .localeCompare(readItemName(b).toLowerCase()),
    );
    return merged;
  },
};

export const findPlatformById = StreamingPlatformCatalog.findById;
export const findPlatformByQuery = StreamingPlatformCatalog.findByQuery;
export const matchesStudioName = StreamingPlatformCatalog.matchesStudioName;
export const matchStudioIds = StreamingPlatformCatalog.matchStudioIds;
export const matchTagNames = StreamingPlatformCatalog.matchTagNames;
export const matchesContainerName = StreamingPlatformCatalog.matchesContainerName;
export const matchContainerIds = StreamingPlatformCatalog.matchContainerIds;
export const getTagQueryCandidates = StreamingPlatformCatalog.getTagQueryCandidates;
export const aggregatePlatformItems = StreamingPlatformCatalog.aggregatePlatformItems;
