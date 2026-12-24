import { useEffect, useRef, useState } from "react";
import toast from "react-hot-toast";
import { getStreamUrl, listTracks, type Track } from "../api/music";
import { AppSwitcher, HomeButton } from "../components/AppSwitcher";

const fmt = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;

export function Music() {
  const [q, setQ] = useState("");
  const [tracks, setTracks] = useState<Track[]>([]);
  const [current, setCurrent] = useState<Track | null>(null);
  const audio = useRef<HTMLAudioElement>(null);
  const retried = useRef(false);

  useEffect(() => {
    const t = setTimeout(() => {
      listTracks(q).then(setTracks).catch(() => toast.error("Failed to load tracks"));
    }, 300);
    return () => clearTimeout(t);
  }, [q]);

  const play = async (track: Track, resumeAt = 0, isRetry = false) => {
    retried.current = isRetry;
    try {
      const el = audio.current!;
      el.src = await getStreamUrl(track.id);
      el.currentTime = resumeAt;
      setCurrent(track);
      await el.play();
    } catch {
      toast.error("Could not play track");
    }
  };

  // Presigned URLs expire after 15 min; on a failed range fetch, re-sign once and resume.
  const onError = () => {
    if (!current || retried.current) return toast.error("Playback failed");
    play(current, audio.current?.currentTime ?? 0, true);
  };

  const next = () => {
    const i = tracks.findIndex((t) => t.id === current?.id);
    if (i >= 0 && i < tracks.length - 1) play(tracks[i + 1]);
  };

  return (
    <div className="h-full flex flex-col bg-gray-950 text-white">
      <header className="flex items-center gap-3 px-4 py-3 border-b border-gray-800">
        <HomeButton />
        <AppSwitcher />
      </header>

      <div className="px-4 py-3">
        <input
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="Search title, artist, album"
          aria-label="Search tracks"
          className="w-full px-4 py-2 rounded-full bg-gray-800 text-sm placeholder-gray-500 outline-none focus:ring-2 focus:ring-indigo-500"
        />
      </div>

      <ul className="flex-1 overflow-y-auto px-2">
        {tracks.map((t) => (
          <li key={t.id}>
            <button
              onClick={() => play(t)}
              className={`w-full flex items-center gap-3 p-2 rounded-xl text-left hover:bg-gray-800 ${
                current?.id === t.id ? "bg-gray-800" : ""
              }`}
            >
              {t.coverUrl ? (
                <img src={t.coverUrl} alt="" className="w-12 h-12 rounded-lg object-cover" />
              ) : (
                <span className="w-12 h-12 rounded-lg bg-gray-700 flex items-center justify-center" aria-hidden>
                  🎵
                </span>
              )}
              <span className="flex-1 min-w-0">
                <span className="block truncate font-medium">{t.title}</span>
                <span className="block truncate text-sm text-gray-400">{t.artist}</span>
              </span>
              {t.durationSec > 0 && <span className="text-xs text-gray-500">{fmt(t.durationSec)}</span>}
            </button>
          </li>
        ))}
        {tracks.length === 0 && <li className="p-6 text-center text-gray-500 text-sm">No tracks yet.</li>}
      </ul>

      <footer className={`border-t border-gray-800 p-3 ${current ? "" : "hidden"}`}>
        <p className="text-sm font-medium truncate">{current?.title}</p>
        <p className="text-xs text-gray-400 truncate mb-2">{current?.artist}</p>
        <audio ref={audio} controls onEnded={next} onError={onError} onPlaying={() => (retried.current = false)} className="w-full" />
      </footer>
    </div>
  );
}
