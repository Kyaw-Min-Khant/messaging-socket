import { useCallback, useEffect, useState, type FormEvent } from "react";
import toast from "react-hot-toast";
import { apiError } from "../../api/admin";
import { createTrack, deleteTrack, listTracks, uploadFile, type Track } from "../../api/music";
import { Card, Field, PrimaryButton, SectionTitle, inputClasses } from "../../components/expenses/ui";

const AUDIO_TYPES = ["audio/mpeg", "audio/mp4", "audio/aac", "audio/x-m4a"];
const IMAGE_TYPES = ["image/jpeg", "image/png", "image/webp"];
const MAX_BYTES = 50 * 1024 * 1024; // Supabase free-plan per-file limit

/** Reads the audio length in the browser, so the admin doesn't type it. */
function audioDuration(file: File): Promise<number> {
  return new Promise((resolve) => {
    const url = URL.createObjectURL(file);
    const a = new Audio();
    a.preload = "metadata";
    a.onloadedmetadata = () => {
      URL.revokeObjectURL(url);
      resolve(Number.isFinite(a.duration) ? Math.round(a.duration) : 0);
    };
    a.onerror = () => {
      URL.revokeObjectURL(url);
      resolve(0);
    };
    a.src = url;
  });
}

/** Some browsers report .m4a as audio/x-m4a; the backend only allows audio/mp4. */
const normalize = (f: File) =>
  f.type === "audio/x-m4a" ? new File([f], f.name, { type: "audio/mp4" }) : f;

const fmt = (s: number) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;

export function MusicScreen() {
  const [tracks, setTracks] = useState<Track[]>([]);
  const [audio, setAudio] = useState<File | null>(null);
  const [cover, setCover] = useState<File | null>(null);
  const [title, setTitle] = useState("");
  const [artist, setArtist] = useState("");
  const [album, setAlbum] = useState("");
  const [step, setStep] = useState<string | null>(null);

  const load = useCallback(() => {
    listTracks("", 0)
      .then(setTracks)
      .catch((e) => toast.error(apiError(e, "Failed to load tracks")));
  }, []);
  useEffect(load, [load]);

  const pickAudio = (f: File | undefined) => {
    if (!f) return setAudio(null);
    if (!AUDIO_TYPES.includes(f.type)) return toast.error("Use an MP3, M4A or AAC file");
    if (f.size > MAX_BYTES) return toast.error("Audio must be 50 MB or smaller");
    setAudio(f);
    if (!title) setTitle(f.name.replace(/\.[^.]+$/, ""));
  };

  const pickCover = (f: File | undefined) => {
    if (!f) return setCover(null);
    if (!IMAGE_TYPES.includes(f.type)) return toast.error("Use a JPG, PNG or WebP image");
    if (f.size > MAX_BYTES) return toast.error("Image must be 50 MB or smaller");
    setCover(f);
  };

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!audio || !title.trim()) return;
    try {
      setStep("Reading audio…");
      const durationSec = await audioDuration(audio);
      setStep("Uploading audio…");
      const objectKey = await uploadFile(normalize(audio));
      let coverKey: string | undefined;
      if (cover) {
        setStep("Uploading cover…");
        coverKey = await uploadFile(cover);
      }
      setStep("Saving…");
      await createTrack({ title: title.trim(), artist: artist.trim(), album: album.trim(), durationSec, objectKey, coverKey });
      toast.success("Track added");
      setAudio(null);
      setCover(null);
      setTitle("");
      setArtist("");
      setAlbum("");
      (e.target as HTMLFormElement).reset();
      load();
    } catch (err) {
      toast.error(apiError(err, "Upload failed"));
    } finally {
      setStep(null);
    }
  };

  const remove = async (t: Track) => {
    if (!confirm(`Delete "${t.title}"? The audio file is removed too.`)) return;
    try {
      await deleteTrack(t.id);
      toast.success("Track deleted");
      load();
    } catch (err) {
      toast.error(apiError(err, "Delete failed"));
    }
  };

  return (
    <div className="space-y-6">
      <Card className="p-4">
        <form onSubmit={submit} className="space-y-4">
          <SectionTitle>Upload track</SectionTitle>
          <Field label="Audio file (MP3, M4A, AAC · max 50 MB)">
            <input
              type="file"
              accept={AUDIO_TYPES.join(",")}
              onChange={(e) => pickAudio(e.target.files?.[0])}
              className="block w-full text-sm text-gray-400 file:mr-3 file:py-2 file:px-4 file:rounded-xl file:border-0 file:bg-gray-800 file:text-white hover:file:bg-gray-700"
              required
            />
          </Field>
          <Field label="Cover image (optional)">
            <input
              type="file"
              accept={IMAGE_TYPES.join(",")}
              onChange={(e) => pickCover(e.target.files?.[0])}
              className="block w-full text-sm text-gray-400 file:mr-3 file:py-2 file:px-4 file:rounded-xl file:border-0 file:bg-gray-800 file:text-white hover:file:bg-gray-700"
            />
          </Field>
          <Field label="Title">
            <input value={title} onChange={(e) => setTitle(e.target.value)} maxLength={200} required className={inputClasses} />
          </Field>
          <div className="grid sm:grid-cols-2 gap-4">
            <Field label="Artist">
              <input value={artist} onChange={(e) => setArtist(e.target.value)} maxLength={200} className={inputClasses} />
            </Field>
            <Field label="Album">
              <input value={album} onChange={(e) => setAlbum(e.target.value)} maxLength={200} className={inputClasses} />
            </Field>
          </div>
          <PrimaryButton disabled={!audio || !title.trim() || step !== null}>{step ?? "Upload"}</PrimaryButton>
        </form>
      </Card>

      <section>
        <SectionTitle>Library (newest first)</SectionTitle>
        <Card>
          <ul className="divide-y divide-gray-800">
            {tracks.map((t) => (
              <li key={t.id} className="flex items-center gap-3 p-3">
                {t.coverUrl ? (
                  <img src={t.coverUrl} alt="" className="w-11 h-11 rounded-lg object-cover shrink-0" />
                ) : (
                  <span className="w-11 h-11 rounded-lg bg-gray-800 flex items-center justify-center shrink-0" aria-hidden>
                    🎵
                  </span>
                )}
                <div className="flex-1 min-w-0">
                  <p className="font-medium truncate">{t.title}</p>
                  <p className="text-xs text-gray-400 truncate">
                    {[t.artist, t.album].filter(Boolean).join(" · ") || "Unknown artist"}
                  </p>
                </div>
                {t.durationSec > 0 && <span className="text-xs text-gray-500">{fmt(t.durationSec)}</span>}
                <button
                  onClick={() => remove(t)}
                  className="px-3 py-1.5 rounded-lg text-xs font-medium text-red-400 hover:bg-red-500/10"
                >
                  Delete
                </button>
              </li>
            ))}
            {tracks.length === 0 && <li className="p-8 text-center text-sm text-gray-500">No tracks yet.</li>}
          </ul>
        </Card>
      </section>
    </div>
  );
}
