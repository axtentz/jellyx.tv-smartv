import type {
  BaseItemDto,
  HttpFetchFn,
  JellyfinClient,
  LiveTvChannelDto,
  LiveTvProgramDto,
  SetupRepository,
} from '@jellyx/jellyfin';

const DEMO_SERVER_URL = 'https://demo.jellyx.local';
const DEMO_USER_ID = 'demo-user-01';
const DEMO_TOKEN = 'demo-token-jellyx-017';

const DEMO_VIEWS: BaseItemDto[] = [
  { Id: 'lib-movies', Name: 'Películas', Type: 'CollectionFolder', CollectionType: 'movies' },
  { Id: 'lib-series', Name: 'Series', Type: 'CollectionFolder', CollectionType: 'tvshows' },
  { Id: 'lib-anime', Name: 'Anime', Type: 'CollectionFolder', CollectionType: 'tvshows' },
];

const DEMO_STUDIOS: BaseItemDto[] = [
  { Id: 'studio-netflix', Name: 'Netflix', Type: 'Studio' },
  { Id: 'studio-prime', Name: 'Amazon Prime Video', Type: 'Studio' },
  { Id: 'studio-disney', Name: 'Disney+', Type: 'Studio' },
  { Id: 'studio-apple', Name: 'Apple TV+', Type: 'Studio' },
  { Id: 'studio-hbo', Name: 'HBO Max', Type: 'Studio' },
  { Id: 'studio-crunchyroll', Name: 'Crunchyroll', Type: 'Studio' },
];

const DEMO_GENRES: BaseItemDto[] = [
  { Id: 'genre-scifi', Name: 'Ciencia Ficción', Type: 'Genre' },
  { Id: 'genre-action', Name: 'Acción', Type: 'Genre' },
  { Id: 'genre-drama', Name: 'Drama', Type: 'Genre' },
  { Id: 'genre-anime', Name: 'Animación', Type: 'Genre' },
];

const DEMO_MOVIES: BaseItemDto[] = [
  {
    Id: 'movie-dune-2',
    Name: 'Dune: Parte Dos',
    Type: 'Movie',
    ProductionYear: 2024,
    PremiereDate: '2024-03-01T00:00:00Z',
    Overview:
      'Paul Atreides se une a Chani y los Fremen mientras busca venganza contra los conspiradores que destruyeron a su familia.',
    CommunityRating: 8.6,
    CriticRating: 92,
    RunTimeTicks: 166 * 60 * 10_000_000,
    Genres: ['Ciencia Ficción', 'Acción'],
    Studios: [{ Id: 'studio-hbo', Name: 'HBO Max' }],
    ProviderIds: { Imdb: 'tt15239678', Tmdb: '693134' },
    ImageTags: { Primary: 'demo', Backdrop: 'demo' },
    BackdropImageTags: ['demo'],
    UserData: { PlaybackPositionTicks: 24 * 60 * 10_000_000, PlayedPercentage: 14 },
  },
  {
    Id: 'movie-blade-runner',
    Name: 'Blade Runner 2049',
    Type: 'Movie',
    ProductionYear: 2017,
    PremiereDate: '2017-10-06T00:00:00Z',
    Overview:
      'El descubrimiento de un secreto largamente enterrado lleva al agente K a buscar a Rick Deckard.',
    CommunityRating: 8.1,
    CriticRating: 88,
    RunTimeTicks: 164 * 60 * 10_000_000,
    Genres: ['Ciencia Ficción', 'Drama'],
    Studios: [{ Id: 'studio-prime', Name: 'Amazon Prime Video' }],
    ProviderIds: { Imdb: 'tt1856101', Tmdb: '335984' },
    ImageTags: { Primary: 'demo', Backdrop: 'demo' },
    BackdropImageTags: ['demo'],
    UserData: { PlaybackPositionTicks: 0 },
  },
  {
    Id: 'movie-spider-verse',
    Name: 'Spider-Man: Across the Spider-Verse',
    Type: 'Movie',
    ProductionYear: 2023,
    PremiereDate: '2023-06-02T00:00:00Z',
    Overview:
      'Miles Morales se embarca en una aventura épica a través del multiverso junto a Gwen Stacy.',
    CommunityRating: 8.7,
    CriticRating: 95,
    RunTimeTicks: 140 * 60 * 10_000_000,
    Genres: ['Animación', 'Acción'],
    Studios: [{ Id: 'studio-disney', Name: 'Disney+' }],
    ProviderIds: { Imdb: 'tt9362722', Tmdb: '569094' },
    ImageTags: { Primary: 'demo', Backdrop: 'demo' },
    BackdropImageTags: ['demo'],
    UserData: { PlaybackPositionTicks: 0 },
  },
];

const DEMO_SERIES: BaseItemDto[] = [
  {
    Id: 'series-severance',
    Name: 'Severance',
    Type: 'Series',
    ProductionYear: 2022,
    PremiereDate: '2025-01-17T00:00:00Z',
    Overview:
      'Mark lidera un equipo de empleados cuyos recuerdos laborales y personales han sido separados quirúrgicamente.',
    CommunityRating: 8.7,
    CriticRating: 97,
    Genres: ['Ciencia Ficción', 'Drama'],
    Studios: [{ Id: 'studio-apple', Name: 'Apple TV+' }],
    ProviderIds: { Imdb: 'tt11280740', Tmdb: '95396' },
    ImageTags: { Primary: 'demo', Backdrop: 'demo' },
    BackdropImageTags: ['demo'],
  },
  {
    Id: 'series-stranger',
    Name: 'Stranger Things',
    Type: 'Series',
    ProductionYear: 2016,
    PremiereDate: '2022-05-27T00:00:00Z',
    Overview:
      'Cuando un niño desaparece en Hawkins, un pueblo pequeño descubre misterios sobrenaturales.',
    CommunityRating: 8.7,
    CriticRating: 91,
    Genres: ['Ciencia Ficción', 'Drama'],
    Studios: [{ Id: 'studio-netflix', Name: 'Netflix' }],
    ProviderIds: { Imdb: 'tt4574334', Tmdb: '66732' },
    ImageTags: { Primary: 'demo', Backdrop: 'demo' },
    BackdropImageTags: ['demo'],
  },
  {
    Id: 'series-frieren',
    Name: 'Frieren: Beyond Journey’s End',
    Type: 'Series',
    ProductionYear: 2023,
    PremiereDate: '2023-09-29T00:00:00Z',
    Overview:
      'Tras derrotar al Rey Demonio, la maga elfa Frieren emprende un nuevo viaje para comprender a los humanos.',
    CommunityRating: 9.0,
    CriticRating: 99,
    Genres: ['Animación', 'Drama'],
    Studios: [{ Id: 'studio-crunchyroll', Name: 'Crunchyroll' }],
    ProviderIds: { Imdb: 'tt22248376', Tmdb: '209867' },
    ImageTags: { Primary: 'demo', Backdrop: 'demo' },
    BackdropImageTags: ['demo'],
  },
];

const DEMO_SEASONS: Record<string, BaseItemDto[]> = {
  'series-severance': [
    { Id: 'season-sev-1', Name: 'Temporada 1', Type: 'Season', IndexNumber: 1, SeriesId: 'series-severance' },
    { Id: 'season-sev-2', Name: 'Temporada 2', Type: 'Season', IndexNumber: 2, SeriesId: 'series-severance' },
  ],
  'series-stranger': [
    { Id: 'season-st-1', Name: 'Temporada 1', Type: 'Season', IndexNumber: 1, SeriesId: 'series-stranger' },
  ],
  'series-frieren': [
    { Id: 'season-fr-1', Name: 'Temporada 1', Type: 'Season', IndexNumber: 1, SeriesId: 'series-frieren' },
  ],
};

const DEMO_EPISODES: BaseItemDto[] = [
  {
    Id: 'ep-sev-101',
    Name: 'Buenas noticias sobre el infierno',
    Type: 'Episode',
    SeriesId: 'series-severance',
    SeriesName: 'Severance',
    SeasonId: 'season-sev-1',
    ParentIndexNumber: 1,
    IndexNumber: 1,
    RunTimeTicks: 57 * 60 * 10_000_000,
    Overview: 'Mark recibe un ascenso en Lumon Industries mientras da la bienvenida a Helly.',
    ImageTags: { Primary: 'demo' },
    UserData: { PlaybackPositionTicks: 12 * 60 * 10_000_000, PlayedPercentage: 21 },
  },
  {
    Id: 'ep-sev-102',
    Name: 'Half Loop',
    Type: 'Episode',
    SeriesId: 'series-severance',
    SeriesName: 'Severance',
    SeasonId: 'season-sev-1',
    ParentIndexNumber: 1,
    IndexNumber: 2,
    RunTimeTicks: 55 * 60 * 10_000_000,
    Overview: 'El equipo entrena a Helly en el refinamiento de macrodatos.',
    ImageTags: { Primary: 'demo' },
  },
  {
    Id: 'ep-fr-101',
    Name: 'El fin del viaje',
    Type: 'Episode',
    SeriesId: 'series-frieren',
    SeriesName: 'Frieren: Beyond Journey’s End',
    SeasonId: 'season-fr-1',
    ParentIndexNumber: 1,
    IndexNumber: 1,
    RunTimeTicks: 24 * 60 * 10_000_000,
    Overview: 'El grupo de héroes regresa a la capital tras diez años de aventura.',
    ImageTags: { Primary: 'demo' },
  },
];

const ALL_DEMO_ITEMS: BaseItemDto[] = [
  ...DEMO_MOVIES,
  ...DEMO_SERIES,
  ...DEMO_EPISODES,
];

function buildDemoChannels(now: Date): LiveTvChannelDto[] {
  const start = new Date(now.getTime() - 15 * 60_000).toISOString();
  const end = new Date(now.getTime() + 45 * 60_000).toISOString();
  return [
    {
      Id: 'ch-101',
      Name: 'Jellyx Cinema 4K',
      Type: 'TvChannel',
      ChannelNumber: '101',
      ChannelType: 'TV',
      Tags: ['4K', 'Cine'],
      UserData: { IsFavorite: true },
      CurrentProgram: {
        Id: 'prog-101-1',
        Name: 'Maratón Sci-Fi UHD',
        ChannelId: 'ch-101',
        StartDate: start,
        EndDate: end,
        Overview: 'Selección especial de ciencia ficción en 4K HDR.',
      },
    },
    {
      Id: 'ch-202',
      Name: 'Noticias 24H',
      Type: 'TvChannel',
      ChannelNumber: '202',
      ChannelType: 'TV',
      Tags: ['Noticias'],
      UserData: { IsFavorite: false },
      CurrentProgram: {
        Id: 'prog-202-1',
        Name: 'Informativo Central',
        ChannelId: 'ch-202',
        StartDate: start,
        EndDate: end,
        Overview: 'Actualidad internacional y tecnología.',
      },
    },
    {
      Id: 'ch-305',
      Name: 'Anime HD',
      Type: 'TvChannel',
      ChannelNumber: '305',
      ChannelType: 'TV',
      Tags: ['Anime'],
      UserData: { IsFavorite: false },
      CurrentProgram: {
        Id: 'prog-305-1',
        Name: 'Estrenos Temporada',
        ChannelId: 'ch-305',
        StartDate: start,
        EndDate: end,
        Overview: 'Bloque continuo de animación japonesa.',
      },
    },
  ];
}

function buildDemoPrograms(now: Date): LiveTvProgramDto[] {
  const channels = buildDemoChannels(now);
  const programs: LiveTvProgramDto[] = [];
  for (const ch of channels) {
    for (let slot = 0; slot < 4; slot += 1) {
      const slotStart = new Date(now.getTime() + slot * 90 * 60_000 - 15 * 60_000);
      const slotEnd = new Date(slotStart.getTime() + 90 * 60_000);
      programs.push({
        Id: `${ch.Id}-prog-${slot}`,
        Name: slot === 0 ? (ch.CurrentProgram?.Name ?? ch.Name) : `${ch.Name} · Bloque ${slot + 1}`,
        ChannelId: ch.Id,
        StartDate: slotStart.toISOString(),
        EndDate: slotEnd.toISOString(),
        Overview: 'Programación demo EPG de 12 horas para validación Smart TV.',
      });
    }
  }
  return programs;
}

function jsonOk(payload: unknown): Response {
  return new Response(JSON.stringify(payload), {
    status: 200,
    headers: { 'Content-Type': 'application/json' },
  });
}

function filterDemoItems(url: URL): BaseItemDto[] {
  const search = (url.searchParams.get('SearchTerm') ?? '').trim().toLowerCase();
  const genresParam = (url.searchParams.get('Genres') ?? '').trim().toLowerCase();
  const studiosParam = (url.searchParams.get('Studios') ?? '').trim().toLowerCase();
  const includeTypes = (url.searchParams.get('IncludeItemTypes') ?? '')
    .split(',')
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
  const parentId = url.searchParams.get('ParentId') ?? '';

  return ALL_DEMO_ITEMS.filter((item) => {
    if (includeTypes.length > 0 && !includeTypes.includes(item.Type.toLowerCase())) {
      return false;
    }
    if (parentId === 'lib-movies' && item.Type !== 'Movie') return false;
    if (parentId === 'lib-series' && item.Type !== 'Series') return false;
    if (
      parentId === 'lib-anime' &&
      !(item.Genres ?? []).some((g) => g.toLowerCase().includes('anim'))
    ) {
      return false;
    }
    if (
      search &&
      !item.Name.toLowerCase().includes(search) &&
      !(item.Overview ?? '').toLowerCase().includes(search)
    ) {
      return false;
    }
    if (
      genresParam &&
      !(item.Genres ?? []).some((g) => g.toLowerCase() === genresParam)
    ) {
      return false;
    }
    if (
      studiosParam &&
      !(item.Studios ?? []).some((s) => (s.Name ?? '').toLowerCase().includes(studiosParam))
    ) {
      return false;
    }
    return true;
  });
}

/**
 * Creates a deterministic offline `HttpFetchFn` simulating a Jellyfin 10.9+ server
 * for Chrome/browser UI testing without a live backend.
 */
export function createDemoFetchFn(): HttpFetchFn {
  return async (input: string): Promise<Response> => {
    if (input.startsWith('data:')) {
      return new Response('', { status: 200 });
    }

    let url: URL;
    try {
      url = new URL(input);
    } catch {
      return jsonOk({});
    }

    const path = url.pathname;
    const now = new Date();

    if (path.endsWith('/System/Info/Public')) {
      return jsonOk({
        Id: 'demo-jellyfin-server',
        ServerName: 'Jellyx Demo Offline',
        Version: '10.9.11',
      });
    }
    if (path.endsWith('/QuickConnect/Enabled')) {
      return jsonOk(false);
    }
    if (path.endsWith('/Users/Views')) {
      return jsonOk({ Items: DEMO_VIEWS, TotalRecordCount: DEMO_VIEWS.length });
    }
    if (path.endsWith('/Users/' + DEMO_USER_ID + '/Views')) {
      return jsonOk({ Items: DEMO_VIEWS, TotalRecordCount: DEMO_VIEWS.length });
    }
    if (path.endsWith('/Studios')) {
      return jsonOk({ Items: DEMO_STUDIOS, TotalRecordCount: DEMO_STUDIOS.length });
    }
    if (path.endsWith('/Genres')) {
      return jsonOk({ Items: DEMO_GENRES, TotalRecordCount: DEMO_GENRES.length });
    }
    if (path.endsWith('/Items/Resume')) {
      const items = [DEMO_MOVIES[0]!, DEMO_EPISODES[0]!];
      return jsonOk({ Items: items, TotalRecordCount: items.length });
    }
    if (path.endsWith('/Shows/NextUp')) {
      const items = [DEMO_EPISODES[1]!];
      return jsonOk({ Items: items, TotalRecordCount: items.length });
    }
    if (path.includes('/Shows/') && path.endsWith('/Seasons')) {
      const parts = path.split('/');
      const seriesId = parts[parts.length - 2] ?? '';
      const seasons = DEMO_SEASONS[seriesId] ?? [];
      return jsonOk({ Items: seasons, TotalRecordCount: seasons.length });
    }
    if (path.includes('/Shows/') && path.endsWith('/Episodes')) {
      const parts = path.split('/');
      const seriesId = parts[parts.length - 2] ?? '';
      const seasonId = url.searchParams.get('SeasonId');
      const eps = DEMO_EPISODES.filter(
        (ep) => ep.SeriesId === seriesId && (!seasonId || ep.SeasonId === seasonId),
      );
      return jsonOk({ Items: eps, TotalRecordCount: eps.length });
    }
    if (path.includes('/Items/') && path.endsWith('/Similar')) {
      const sim = [...DEMO_MOVIES, ...DEMO_SERIES].slice(0, 4);
      return jsonOk({ Items: sim, TotalRecordCount: sim.length });
    }
    if (path.includes('/Items/') && path.endsWith('/PlaybackInfo')) {
      const parts = path.split('/');
      const itemId = parts[parts.length - 2] ?? 'demo-item';
      return jsonOk({
        PlaySessionId: 'demo-play-session',
        MediaSources: [
          {
            Id: `source-${itemId}`,
            Name: '1080p SDR Demo',
            Container: 'mp4',
            Protocol: 'Http',
            SupportsDirectPlay: true,
            SupportsDirectStream: true,
            SupportsTranscoding: false,
            DirectStreamUrl: `${DEMO_SERVER_URL}/Videos/${itemId}/stream.mp4`,
            MediaStreams: [
              { Type: 'Video', Index: 0, Codec: 'h264', Width: 1920, Height: 1080, BitRate: 8_000_000 },
              { Type: 'Audio', Index: 1, Codec: 'aac', Language: 'spa', DisplayTitle: 'Español (AAC)', IsDefault: true },
              { Type: 'Subtitle', Index: 2, Codec: 'subrip', Language: 'spa', DisplayTitle: 'Español (SRT)' },
            ],
          },
        ],
      });
    }
    if (path.endsWith('/LiveTv/Channels')) {
      const channels = buildDemoChannels(now);
      return jsonOk({ Items: channels, TotalRecordCount: channels.length });
    }
    if (path.endsWith('/LiveTv/Programs')) {
      const programs = buildDemoPrograms(now);
      return jsonOk({ Items: programs, TotalRecordCount: programs.length });
    }
    if (path.includes('/Users/' + DEMO_USER_ID + '/Items/')) {
      const id = decodeURIComponent(path.split('/').pop() ?? '');
      const found = ALL_DEMO_ITEMS.find((i) => i.Id === id) ?? DEMO_MOVIES[0]!;
      return jsonOk(found);
    }
    if (path.endsWith('/Users/' + DEMO_USER_ID + '/Items')) {
      const filtered = filterDemoItems(url);
      return jsonOk({ Items: filtered, TotalRecordCount: filtered.length });
    }

    return jsonOk({ Items: [], TotalRecordCount: 0 });
  };
}

export async function seedDemoServer(
  setup: SetupRepository,
  jellyfin: JellyfinClient,
): Promise<void> {
  await setup.addServer(DEMO_SERVER_URL);
  await setup.reconcileAuthResult({
    ServerId: 'demo-jellyfin-server',
    AccessToken: DEMO_TOKEN,
    User: {
      Id: DEMO_USER_ID,
      Name: 'Demo TV',
    },
  });
  jellyfin.setBaseUrl(DEMO_SERVER_URL);
  jellyfin.setAuth(DEMO_TOKEN, DEMO_USER_ID);
}
