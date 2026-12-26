import apiClient from "./client";
import type { ApiResponse } from "../types";

export interface Track {
  id: string;
  title: string;
  artist: string;
  album: string;
  durationSec: number;
  coverUrl?: string;
  createdAt: string;
}

export async function listTracks(q = "", offset = 0): Promise<Track[]> {
  const { data } = await apiClient.get<ApiResponse<Track[]>>("/music/tracks", {
    params: { q, offset },
  });
  return data.data ?? [];
}

/** Short-lived (15 min) signed Supabase Storage URL; the browser streams it with Range requests. */
export async function getStreamUrl(id: string): Promise<string> {
  const { data } = await apiClient.get<ApiResponse<{ url: string }>>(
    `/music/tracks/${id}/stream`,
  );
  if (!data.data) throw new Error("No stream URL");
  return data.data.url;
}

// ── Admin ────────────────────────────────────────────────────────────────────

export interface NewTrack {
  title: string;
  artist: string;
  album: string;
  durationSec: number;
  objectKey: string;
  coverKey?: string;
}

/** Uploads a file straight to Supabase Storage via a signed URL; returns its storage key. */
export async function uploadFile(file: File): Promise<string> {
  const { data } = await apiClient.post<
    ApiResponse<{ url: string; key: string }>
  >("/music/tracks/upload-url", {
    contentType: file.type,
  });
  const { url, key } = data.data!;
  // Plain fetch: the signed URL is absolute and must not get our cookies or base URL.
  const res = await fetch(url, {
    method: "PUT",
    headers: { "Content-Type": file.type },
    body: file,
  });
  if (!res.ok) throw new Error(`Upload failed (${res.status})`);
  return key;
}

export async function createTrack(track: NewTrack): Promise<Track> {
  const { data } = await apiClient.post<ApiResponse<Track>>(
    "/music/tracks",
    track,
  );
  return data.data!;
}

export async function deleteTrack(id: string): Promise<void> {
  await apiClient.delete(`/music/tracks/${id}`);
}

/** Empty objectKey/coverKey keep the current file; removeCover drops the cover. */
export interface TrackEdit {
  title: string;
  artist: string;
  album: string;
  objectKey?: string;
  durationSec?: number;
  coverKey?: string;
  removeCover?: boolean;
}

export async function updateTrack(id: string, edit: TrackEdit): Promise<Track> {
  const { data } = await apiClient.patch<ApiResponse<Track>>(
    `/music/tracks/${id}`,
    edit,
  );
  return data.data!;
}
