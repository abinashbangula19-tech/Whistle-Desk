'use client';

import { useState } from 'react';
import { Building2 } from 'lucide-react';

import { cn } from '@/lib/utils';

interface PropertyThumbnailProps {
  src?: string | null;
  alt: string;
  aspect?: '4/3' | '16/10';
  className?: string;
}

export function PropertyThumbnail({
  src,
  alt,
  aspect = '4/3',
  className,
}: PropertyThumbnailProps) {
  const [failedSrc, setFailedSrc] = useState<string | null>(null);
  const trimmedSrc = src?.trim() || null;
  const showFallback = !trimmedSrc || failedSrc === trimmedSrc;

  return (
    <div
      className={cn(
        'relative overflow-hidden bg-muted',
        aspect === '16/10' ? 'aspect-[16/10]' : 'aspect-[4/3]',
        className,
      )}
    >
      {showFallback ? (
        <div
          aria-hidden="true"
          className="flex h-full w-full flex-col items-center justify-center gap-1 bg-card-2 text-muted-foreground/60"
        >
          <Building2 className="h-5 w-5 stroke-[1.5]" />
        </div>
      ) : (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={trimmedSrc}
          alt={alt}
          loading="lazy"
          decoding="async"
          onError={() => setFailedSrc(trimmedSrc)}
          className="h-full w-full object-cover transition-transform duration-300 group-hover/card:scale-[1.02]"
        />
      )}
    </div>
  );
}
