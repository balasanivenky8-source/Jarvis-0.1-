import { useState } from 'react';
import { ExternalLink, Image as ImageIcon, X } from 'lucide-react';
import type { PhotoItem, PhotoShowcase } from '../types/assistant';

interface PhotoShowcasePanelProps {
  showcases: PhotoShowcase[];
  activeShowcaseId: string | null;
  onSelectShowcase: (id: string) => void;
  loadingQuery: string | null;
  onOpenLightbox: (photo: PhotoItem) => void;
  onDismiss: () => void;
}

function PhotoTile({
  photo,
  selected,
  onSelect,
  onZoom,
  isSingle,
}: {
  photo: PhotoItem;
  selected: boolean;
  onSelect: () => void;
  onZoom: () => void;
  isSingle: boolean;
}) {
  const [failed, setFailed] = useState(false);

  return (
    <button
      type="button"
      onClick={() => {
        if (selected) {
          onZoom();
        } else {
          onSelect();
        }
      }}
      onDoubleClick={onZoom}
      aria-label={`View photo of ${photo.title}`}
      className={`group relative overflow-hidden rounded-xl bg-[#1a1a22] text-left transition-all duration-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#d9a88f] ${
        isSingle ? 'aspect-[16/9] w-full' : 'aspect-[4/3] w-full'
      } ${selected ? 'ring-2 ring-[#d9a88f]/85' : 'ring-1 ring-white/10 hover:ring-white/25'}`}
    >
      {!failed ? (
        <img
          src={photo.thumbnailUrl}
          alt={photo.title}
          loading="lazy"
          referrerPolicy="no-referrer"
          onError={() => setFailed(true)}
          className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-[1.03]"
        />
      ) : (
        <div className="flex h-full w-full flex-col items-center justify-center gap-2 bg-gradient-to-br from-[#232028] to-[#141418] p-4 text-center">
          <ImageIcon className="h-6 w-6 text-[#9a968f]" aria-hidden="true" />
          <span className="line-clamp-2 text-xs text-[#9a968f]">{photo.title}</span>
        </div>
      )}
    </button>
  );
}

export function PhotoShowcasePanel({
  showcases,
  activeShowcaseId,
  onSelectShowcase,
  loadingQuery,
  onOpenLightbox,
  onDismiss,
}: PhotoShowcasePanelProps) {
  const activeShowcase =
    showcases.find((item) => item.id === activeShowcaseId) ||
    showcases[showcases.length - 1] ||
    null;

  const [selectedPhotoId, setSelectedPhotoId] = useState<string | null>(null);

  if (!loadingQuery && !activeShowcase) {
    return null;
  }

  const photos = activeShowcase?.photos ?? [];
  const selectedPhoto =
    photos.find((p) => p.id === selectedPhotoId) || photos[0] || null;

  const gridClass =
    photos.length <= 1
      ? 'grid-cols-1'
      : photos.length === 2
        ? 'grid-cols-2'
        : photos.length === 3
          ? 'grid-cols-2 sm:grid-cols-3'
          : 'grid-cols-2 sm:grid-cols-4';

  return (
    <section
      aria-label="Visual photo showcase"
      className="animate-caption-in mb-6 overflow-hidden rounded-2xl border border-white/[0.08] bg-[#16161b]"
    >
      {/* Top: Photos ONLY (clean edge-to-edge imagery with zero text overlays) */}
      {loadingQuery && !activeShowcase ? (
        <div className="p-3 sm:p-4">
          <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4 sm:gap-3">
            {[0, 1, 2, 3].map((slot) => (
              <div
                key={slot}
                className="aspect-[4/3] w-full animate-pulse rounded-xl bg-[#22222b]"
              />
            ))}
          </div>
          <div className="mt-4 space-y-2.5 px-1 pb-1">
            <div className="h-5 w-48 animate-pulse rounded bg-[#22222b]" />
            <div className="h-3.5 w-full animate-pulse rounded bg-[#22222b]/70" />
            <div className="h-3.5 w-4/5 animate-pulse rounded bg-[#22222b]/70" />
          </div>
        </div>
      ) : (
        activeShowcase && (
          <>
            {photos.length > 0 && (
              <div className="p-3 pb-0 sm:p-4 sm:pb-0">
                <div className={`grid gap-2.5 sm:gap-3 ${gridClass}`}>
                  {photos.map((photo) => (
                    <PhotoTile
                      key={photo.id}
                      photo={photo}
                      isSingle={photos.length === 1}
                      selected={selectedPhoto?.id === photo.id}
                      onSelect={() => setSelectedPhotoId(photo.id)}
                      onZoom={() => onOpenLightbox(photo)}
                    />
                  ))}
                </div>
              </div>
            )}

            {/* Directly Below Photos: Detailed Information */}
            <div className="p-4 sm:p-5">
              <div className="flex items-start justify-between gap-4">
                <div className="min-w-0">
                  <h2 className="font-display text-lg font-semibold leading-snug text-[#f2f0ec] sm:text-xl">
                    {activeShowcase.title}
                  </h2>
                  <p className="mt-1 text-xs text-[#9a968f]">
                    {photos.length > 0
                      ? `${photos.length} ${photos.length === 1 ? 'photo' : 'photos'} · Tap a photo to inspect details or tap again to enlarge`
                      : 'No matching photographs returned'}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={onDismiss}
                  aria-label="Close photo showcase"
                  className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-[#9a968f] transition-colors hover:bg-white/[0.06] hover:text-[#f2f0ec] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#d9a88f]"
                >
                  <X className="h-4 w-4" aria-hidden="true" />
                </button>
              </div>

              {/* Topic switcher if multiple lookups happened */}
              {showcases.length > 1 && (
                <div
                  className="mt-3 flex items-center gap-1.5 overflow-x-auto pb-1"
                  role="tablist"
                  aria-label="Previous visual lookups"
                >
                  {showcases.map((sc) => {
                    const active = sc.id === activeShowcase.id;
                    return (
                      <button
                        key={sc.id}
                        type="button"
                        role="tab"
                        aria-selected={active}
                        onClick={() => {
                          onSelectShowcase(sc.id);
                          setSelectedPhotoId(null);
                        }}
                        className={`shrink-0 whitespace-nowrap rounded-lg px-3 py-1.5 text-xs font-medium transition-colors ${
                          active
                            ? 'bg-white/[0.12] text-[#f2f0ec]'
                            : 'text-[#9a968f] hover:bg-white/[0.05] hover:text-[#f2f0ec]'
                        }`}
                      >
                        {sc.title}
                      </button>
                    );
                  })}
                </div>
              )}

              {/* Selected Photo Detailed Information */}
              {selectedPhoto ? (
                <div className="mt-4 border-t border-white/[0.08] pt-4">
                  <div className="flex flex-wrap items-baseline justify-between gap-2">
                    <h3 className="font-display text-[15px] font-semibold text-[#f2f0ec]">
                      {selectedPhoto.title}
                    </h3>
                    <div className="flex items-center gap-2 text-xs text-[#9a968f]">
                      <span>{selectedPhoto.source}</span>
                      <span aria-hidden="true">·</span>
                      <a
                        href={selectedPhoto.pageUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 text-[#d9a88f] transition-colors hover:text-[#e6c2ae]"
                      >
                        <span>Source</span>
                        <ExternalLink className="h-3 w-3" aria-hidden="true" />
                      </a>
                    </div>
                  </div>
                  <p className="mt-2 max-w-[70ch] text-[14px] leading-relaxed text-[#d7d4ce]">
                    {selectedPhoto.details}
                  </p>
                  {selectedPhoto.shortNote &&
                    selectedPhoto.shortNote.toLowerCase() !== 'reference photograph' && (
                      <p className="mt-2 text-xs text-[#9a968f]">
                        {selectedPhoto.shortNote}
                      </p>
                    )}

                  {/* Remaining photos summary rows */}
                  {photos.length > 1 && (
                    <div className="mt-4 grid gap-2 border-t border-white/[0.06] pt-3 sm:grid-cols-2">
                      {photos.map((photo, index) => {
                        const isSelected = photo.id === selectedPhoto.id;
                        return (
                          <button
                            key={photo.id}
                            type="button"
                            onClick={() => setSelectedPhotoId(photo.id)}
                            className={`rounded-lg px-3 py-2 text-left transition-colors ${
                              isSelected
                                ? 'bg-white/[0.08] text-[#f2f0ec]'
                                : 'text-[#9a968f] hover:bg-white/[0.04] hover:text-[#f2f0ec]'
                            }`}
                          >
                            <div className="flex items-baseline gap-2">
                              <span className="font-mono text-[11px] tabular-nums text-[#d9a88f]">
                                0{index + 1}
                              </span>
                              <span className="truncate text-xs font-medium text-[#f2f0ec]">
                                {photo.title}
                              </span>
                            </div>
                            <p className="mt-0.5 line-clamp-1 pl-6 text-xs text-[#9a968f]">
                              {photo.details}
                            </p>
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>
              ) : (
                <p className="mt-3 max-w-[68ch] text-sm leading-relaxed text-[#c9c6c0]">
                  {activeShowcase.overview}
                </p>
              )}

              {loadingQuery && (
                <p className="mt-3 text-xs text-[#d9a88f]">
                  Finding photos for “{loadingQuery}”…
                </p>
              )}
            </div>
          </>
        )
      )}
    </section>
  );
}
