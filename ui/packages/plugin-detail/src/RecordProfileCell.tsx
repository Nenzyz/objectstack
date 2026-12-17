/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * ADR-0168 D10 — the compact record profile a `display: 'profile'` entry draws:
 * the image (the object's `imageField`, else initials of the name), the display
 * name as a link to the record (not linked for the page's own record), and up to
 * three subtitle fields in one muted line joined by " · ". A phone, email or URL
 * subtitle value keeps its click-to-act cell renderer.
 */
import * as React from 'react';
import { Avatar, AvatarFallback, AvatarImage } from '@object-ui/components';
import { useRelatedRecordActions } from '@object-ui/react';
import { getCellRenderer, resolveCellRendererType } from '@object-ui/fields';
import type { DetailViewFieldProfile, FieldMetadata } from '@object-ui/types';
import { enrichDetailField } from './fieldEnrichment';
import { profileInitials } from './recordProfile';

const NAME_CLASS =
  'block max-w-full truncate rounded-sm text-left text-sm font-medium text-primary underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring';

function ProfileName({ profile }: { profile: DetailViewFieldProfile }): React.ReactElement {
  const host = useRelatedRecordActions();
  const id = profile.recordId;
  if (profile.own || id === undefined) {
    return <span className="block max-w-full truncate text-sm font-medium text-foreground">{profile.name}</span>;
  }
  const href = host?.recordHref ? host.recordHref(profile.objectName, id) : null;
  const open = host?.openRecord ? () => host.openRecord!(profile.objectName, id) : undefined;
  if (href) {
    return (
      <a
        href={href}
        className={NAME_CLASS}
        onClick={(event) => {
          if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0) return;
          if (!open) return;
          event.preventDefault();
          open();
        }}
      >
        {profile.name}
      </a>
    );
  }
  if (open) {
    return (
      <button type="button" className={NAME_CLASS} onClick={open}>
        {profile.name}
      </button>
    );
  }
  return <span className="block max-w-full truncate text-sm font-medium text-foreground">{profile.name}</span>;
}

function SubtitleValue({ item }: { item: DetailViewFieldProfile['subtitles'][number] }): React.ReactElement {
  const enriched = enrichDetailField({ name: item.name }, item.field) as Record<string, any>;
  const type = resolveCellRendererType(enriched as { type?: string; format?: string });
  const CellRenderer = type ? getCellRenderer(type) : undefined;
  if (!CellRenderer) return <span>{String(item.value)}</span>;
  return <CellRenderer value={item.value} field={enriched as unknown as FieldMetadata} />;
}

export function RecordProfileCell({ profile }: { profile: DetailViewFieldProfile }): React.ReactElement {
  return (
    <div className="flex min-w-0 items-center gap-3" data-record-profile={profile.own ? 'own' : 'reference'}>
      <Avatar className="h-10 w-10 shrink-0">
        {profile.imageUrl ? <AvatarImage src={profile.imageUrl} alt="" /> : null}
        <AvatarFallback data-profile-avatar="">{profileInitials(profile.name)}</AvatarFallback>
      </Avatar>
      <div className="min-w-0 flex-1">
        <ProfileName profile={profile} />
        {profile.subtitles.length > 0 && (
          <div
            data-profile-subtitle=""
            className="flex min-w-0 flex-wrap items-baseline gap-x-1 text-xs text-muted-foreground"
          >
            {profile.subtitles.map((item, i) => (
              <React.Fragment key={item.name}>
                {i > 0 && <span aria-hidden="true"> · </span>}
                <span className="min-w-0 break-words"><SubtitleValue item={item} /></span>
              </React.Fragment>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
