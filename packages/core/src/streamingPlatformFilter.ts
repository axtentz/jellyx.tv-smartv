export interface StreamingPlatformSpec {
  readonly id: string;
  readonly displayLabel: string;
  readonly queryAliases: readonly string[];
  readonly exactStudioNames: readonly string[];
  readonly studioContainsTokens: readonly string[];
  readonly excludedStudioTokens: readonly string[];
  readonly tagNames: readonly string[];
}

export type ServerStudioEntry =
  | { id: string; name: string }
  | readonly [string, string];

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
  return /^[a-z0-9]$/i.test(ch);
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
      const id = Array.isArray(entry) ? entry[0] : (entry as { id: string; name: string }).id;
      const name = Array.isArray(entry) ? entry[1] : (entry as { id: string; name: string }).name;
      if (StreamingPlatformCatalog.matchesStudioName(spec, name) && !seen.has(id)) {
        seen.add(id);
        ids.push(id);
      }
    }
    return ids;
  },
};

export const findPlatformById = StreamingPlatformCatalog.findById;
export const findPlatformByQuery = StreamingPlatformCatalog.findByQuery;
export const matchesStudioName = StreamingPlatformCatalog.matchesStudioName;
export const matchStudioIds = StreamingPlatformCatalog.matchStudioIds;
