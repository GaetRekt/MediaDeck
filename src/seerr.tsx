// A title to request through Seerr (api.ts: Jellyfin Enhanced's routes): its backdrop, poster, year, overview and
// where it stands — « Demander » when nobody asked yet (a whole series is asked season by season by Seerr itself), the
// state of the request otherwise, « Voir dans Jellyfin » once it is there. Entirely with the controller.
import { useEffect, useState } from 'react';
import { Focusable } from '@decky/ui';
import { FaCheck, FaHourglassHalf, FaPlay, FaPlus } from 'react-icons/fa';
import * as api from './api';
import { plain, tr } from './i18n';
import { cx, CxButton, cxMix } from './ui/console';
import { fs } from './look';

export function SeerrView({ id, onOpen, say }: { id: string; onOpen: (c: api.Card) => void; say: (m: string) => void }) {
  const [it, setIt] = useState<api.SeerrItem | null>(null);
  const [error, setError] = useState('');
  const [asking, setAsking] = useState(false);
  useEffect(() => { let dead = false; api.seerrItem(id).then((x) => { if (!dead) setIt(x); }).catch((e) => { if (!dead) setError(String(e?.message || e)); }); return () => { dead = true; }; }, [id]);
  if (error) return <div style={{ padding: 40, color: cx.warn, fontSize: fs(18) }}>{error}</div>;
  if (!it) return <div style={{ padding: 40, color: cx.dim, fontSize: fs(18) }}>{tr('Lecture de la fiche…', 'Reading the page…')}</div>;
  const ask = async () => {
    if (asking) return;
    setAsking(true);
    try { await api.seerrAsk(it); setIt({ ...it, status: 2 }); say(tr(`« ${it.title} » est demandé : une notification préviendra quand il sera disponible.`, `“${it.title}” is requested: a notification will tell you when it is available.`)); }
    catch (e: any) { say(String(e?.message || e)); }
    finally { setAsking(false); }
  };
  const state = api.seerrStatus(it.status);
  return (
    <div style={{ position: 'relative', minHeight: 560 }}>
      {it.backdrop && <div style={{ position: 'absolute', inset: 0, height: 560, background: `center/cover url("${it.backdrop}")`, opacity: 0.55 }} />}
      <div style={{ position: 'absolute', inset: 0, height: 560, background: `linear-gradient(90deg, ${cxMix(cx.ink, 96)} 0%, ${cxMix(cx.ink, 70)} 50%, ${cxMix(cx.ink, 20)} 100%), linear-gradient(0deg, ${cx.ink} 0%, transparent 45%)` }} />
      <Focusable flow-children="row" style={{ position: 'relative', display: 'flex', gap: 36, padding: '48px 60px', alignItems: 'flex-end' }}>
        {it.poster && <img src={it.poster} alt="" onError={(e) => { e.currentTarget.style.visibility = 'hidden'; }} style={{ width: 230, borderRadius: 14, boxShadow: `0 18px 50px ${cxMix(cx.shade, 60)}`, flex: '0 0 auto' }} />}
        <div style={{ minWidth: 0, maxWidth: 820 }}>
          <div style={{ color: cx.accent, fontSize: fs(16), fontWeight: 800 }}>{it.status >= 2 ? (it.type === 'tv' ? tr('Série', 'Series') : tr('Film', 'Film')) : it.type === 'tv' ? tr('Série · à demander', 'Series · to request') : tr('Film · à demander', 'Film · to request')}</div>
          <div style={{ color: cx.text, fontSize: fs(38), fontWeight: 800, lineHeight: 1.1, marginTop: 8 }}>{plain(it.title)}</div>
          <div style={{ color: cxMix(cx.text, 80), fontSize: fs(17), marginTop: 10 }}>{[it.year, state].filter(Boolean).join(' · ')}</div>
          {it.overview && <div style={{ color: cxMix(cx.text, 80), fontSize: fs(17), lineHeight: 1.5, marginTop: 14, display: '-webkit-box', WebkitLineClamp: 5, WebkitBoxOrient: 'vertical', overflow: 'hidden' }}>{it.overview}</div>}
          <Focusable flow-children="row" style={{ display: 'flex', gap: 12, marginTop: 22, flexWrap: 'wrap' }}>
            {it.jellyfinId && (it.status === 5 || it.status === 4)
              ? <CxButton kind="main" className="md-first" icon={<FaPlay />} onClick={() => onOpen({ kind: 'jellyfin', id: it.jellyfinId!, title: it.title })}>{tr('Voir dans Jellyfin', 'Open in Jellyfin')}</CxButton>
              : it.status >= 2
                ? <CxButton on className="md-first" icon={it.status === 3 ? <FaHourglassHalf /> : <FaCheck />} onClick={() => say(tr('Demande déjà faite : une notification préviendra.', 'Already requested: a notification will tell you.'))}>{state}</CxButton>
                : <CxButton kind="main" className="md-first" icon={<FaPlus />} onClick={() => void ask()}>{asking ? tr('Demande…', 'Requesting…') : it.type === 'tv' ? tr('Demander la série', 'Request the series') : tr('Demander le film', 'Request the film')}</CxButton>}
          </Focusable>
        </div>
      </Focusable>
    </div>
  );
}
