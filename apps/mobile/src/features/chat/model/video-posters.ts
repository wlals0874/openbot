import type { VideoThumbnail } from "expo-video";

const MAX_POSTERS = 24;

export interface VideoPoster {
  thumbnail: VideoThumbnail;
  duration: number | null;
}

const posters = new Map<string, VideoPoster>();

export function knownPoster(key: string): VideoPoster | null {
  return posters.get(key) ?? null;
}

export function rememberPoster(key: string, poster: VideoPoster) {
  posters.delete(key);
  posters.set(key, poster);
  for (const oldest of posters.keys()) {
    if (posters.size <= MAX_POSTERS) break;
    posters.delete(oldest);
  }
}

// The frame a sent video showed while it uploaded is the host copy's first frame too.
export function carryPoster(from: string, to: string) {
  const poster = posters.get(from);
  if (poster && !posters.has(to)) rememberPoster(to, poster);
}
