import { For, Show, createEffect, createSignal, type Component } from 'solid-js';
import type { JellyfinClient, PersonInfoDto } from '@jellyx/jellyfin';
import { useSpatialFocusable } from '../spatial/useSpatialFocusable';

export interface ActorsRowProps {
  readonly actors: readonly PersonInfoDto[];
  readonly client: JellyfinClient;
  readonly onActorClick: (person: PersonInfoDto) => void;
  readonly title?: string;
  readonly group?: string;
}

export function getPersonInitials(name?: string): string {
  const trimmed = (name ?? '').trim();
  if (!trimmed) return '?';
  const parts = trimmed.split(/\s+/).filter(Boolean);
  if (parts.length === 1) {
    return (parts[0] ?? '').slice(0, 2).toUpperCase();
  }
  const first = (parts[0] ?? '').charAt(0);
  const last = (parts[parts.length - 1] ?? '').charAt(0);
  return `${first}${last}`.toUpperCase();
}

export function getPersonPhotoUrl(
  client: JellyfinClient,
  person: Pick<PersonInfoDto, 'Id' | 'PrimaryImageTag'>,
): string | null {
  const tag = typeof person.PrimaryImageTag === 'string' ? person.PrimaryImageTag.trim() : '';
  if (!tag) return null;
  return client.getImageUrl(person.Id, {
    imageType: 'Primary',
    tag,
    maxWidth: 240,
    quality: 85,
  });
}

interface ActorCardProps {
  readonly person: PersonInfoDto;
  readonly index: number;
  readonly client: JellyfinClient;
  readonly group: string;
  readonly onSelect: (person: PersonInfoDto) => void;
}

const ActorCard: Component<ActorCardProps> = (props) => {
  const spatial = useSpatialFocusable({
    id: `actor-${props.person.Id}-${props.index}`,
    group: props.group,
    onSelect: () => props.onSelect(props.person),
  });

  const photoUrl = () => getPersonPhotoUrl(props.client, props.person);
  const initials = () => getPersonInitials(props.person.Name);

  const [imgFailed, setImgFailed] = createSignal(false);
  createEffect(() => {
    photoUrl();
    setImgFailed(false);
  });

  const displayName = () => props.person.Name ?? 'Desconocido';
  const roleText = () => (props.person.Role ?? '').trim();

  return (
    <div
      ref={spatial.setRef}
      tabIndex={-1}
      role="button"
      aria-label={roleText() ? `${displayName()} — ${roleText()}` : displayName()}
      class={`jx-actor-card ${spatial.isFocused() ? 'jx-actor-card--focused' : ''}`}
      onMouseEnter={spatial.onMouseEnter}
      onClick={spatial.onClick}
    >
      <div class="jx-actor-photo-wrap">
        <Show
          when={!imgFailed() ? photoUrl() : null}
          fallback={
            <div class="jx-actor-fallback" aria-hidden="true">
              {initials()}
            </div>
          }
        >
          {(url) => (
            <img
              class="jx-actor-photo"
              src={url()}
              alt={displayName()}
              loading="lazy"
              decoding="async"
              onError={() => setImgFailed(true)}
            />
          )}
        </Show>
      </div>
      <div class="jx-actor-name">{displayName()}</div>
      <Show when={roleText()}>
        <div class="jx-actor-role">{roleText()}</div>
      </Show>
    </div>
  );
};

/**
 * Horizontal scrollable & D-pad focusable cast row matching Android Mobile's ActorsRow/PersonItem.
 * Never requests a person image without a non-empty PrimaryImageTag.
 */
export const ActorsRow: Component<ActorsRowProps> = (props) => {
  const group = () => props.group ?? 'detail-actors';

  return (
    <Show when={props.actors.length > 0}>
      <section class="jx-row-section">
        <h2 class="jx-row-title">{props.title ?? 'Reparto y equipo'}</h2>
        <div class="jx-actors-row">
          <For each={props.actors}>
            {(person, idx) => (
              <ActorCard
                person={person}
                index={idx()}
                client={props.client}
                group={group()}
                onSelect={props.onActorClick}
              />
            )}
          </For>
        </div>
      </section>
    </Show>
  );
};
