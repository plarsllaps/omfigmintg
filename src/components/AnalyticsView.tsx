import { useMemo, useState } from 'react';
import type { AnalyticsResponse, PersonaId } from '../types/dashboard';

interface AnalyticsViewProps {
  analytics: AnalyticsResponse | null;
  loading: boolean;
  onSyncAll: () => void;
}

const PERSONA_COLORS: Record<PersonaId, string> = {
  charlotte: '#F472B6',
  james: '#38BDF8',
  milo: '#FBBF24',
};

const PERSONA_NAMES: Record<PersonaId, string> = {
  charlotte: 'Charlotte',
  james: 'James',
  milo: 'Milo',
};

type MetricKey = 'views' | 'watchMinutes' | 'avgRetentionPct';

export function AnalyticsView({ analytics, loading, onSyncAll }: AnalyticsViewProps) {
  const [metric, setMetric] = useState<MetricKey>('views');
  const [filterPersona, setFilterPersona] = useState<PersonaId | 'all'>('all');
  const [sortBy, setSortBy] = useState<'createdAt' | 'views' | 'retentionPct'>('createdAt');
  const [previewVideoId, setPreviewVideoId] = useState<string | null>(null);
  const [videoLimit, setVideoLimit] = useState(10);

  const dates = useMemo(() => {
    if (!analytics) return [];
    return Array.from(new Set(analytics.timeseries.map((d) => d.date))).sort();
  }, [analytics]);

  const seriesByPersona = useMemo(() => {
    const map: Record<PersonaId, number[]> = { charlotte: [], james: [], milo: [] };
    if (!analytics || dates.length === 0) return map;
    for (const pid of ['charlotte', 'james', 'milo'] as PersonaId[]) {
      map[pid] = dates.map((d) => {
        const row = analytics.timeseries.find((t) => t.personaId === pid && t.date === d);
        return row ? Number(row[metric]) : 0;
      });
    }
    return map;
  }, [analytics, dates, metric]);

  const maxChartVal = useMemo(() => {
    const all = [
      ...seriesByPersona.charlotte,
      ...seriesByPersona.james,
      ...seriesByPersona.milo,
    ];
    return Math.max(10, ...all);
  }, [seriesByPersona]);

  const filteredVideos = useMemo(() => {
    if (!analytics) return [];
    const list =
      filterPersona === 'all'
        ? [...analytics.videos]
        : analytics.videos.filter((v) => v.personaId === filterPersona);

    list.sort((a, b) => {
      if (sortBy === 'views') return b.views - a.views;
      if (sortBy === 'retentionPct') return b.retentionPct - a.retentionPct;
      return Date.parse(b.createdAt) - Date.parse(a.createdAt);
    });
    return list;
  }, [analytics, filterPersona, sortBy]);

  const visibleVideos = filteredVideos.slice(0, videoLimit);

  if (loading && !analytics) {
    return (
      <div className="p-8 bg-slate-900 border border-slate-800 rounded-lg text-sm text-slate-400">
        Loading channel and video analytics...
      </div>
    );
  }

  if (!analytics) {
    return (
      <div className="p-8 bg-slate-900 border border-slate-800 rounded-lg text-sm text-slate-400">
        No analytics records found.
      </div>
    );
  }

  const chartW = 860;
  const chartH = 240;
  const padL = 48;
  const padR = 20;
  const padT = 18;
  const padB = 34;
  const plotW = chartW - padL - padR;
  const plotH = chartH - padT - padB;

  const toPoints = (vals: number[]) =>
    vals
      .map((v, i) => {
        const x = padL + (dates.length > 1 ? (i / (dates.length - 1)) * plotW : plotW / 2);
        const y = padT + plotH - (v / maxChartVal) * plotH;
        return `${x.toFixed(1)},${y.toFixed(1)}`;
      })
      .join(' ');

  return (
    <div className="space-y-6">
      {/* Cross-Channel Comparison Cards */}
      <section aria-label="Channel performance comparison" className="grid grid-cols-1 md:grid-cols-3 gap-4">
        {analytics.channels.map((ch) => (
          <div key={ch.personaId} className="bg-slate-900 border border-slate-800 rounded-lg p-5 space-y-4">
            <div className="flex items-start justify-between gap-2">
              <div>
                <h2 className="text-base font-semibold text-slate-100">{ch.name}</h2>
                <p className="text-xs text-slate-400 mt-0.5">
                  {ch.trope} · {ch.channelTitle}
                </p>
              </div>
              <span
                className="w-2.5 h-2.5 rounded-sm mt-1.5 shrink-0"
                style={{ backgroundColor: PERSONA_COLORS[ch.personaId] }}
                aria-hidden="true"
              />
            </div>

            <div className="grid grid-cols-3 gap-3 pt-2 border-t border-slate-800">
              <div>
                <span className="text-xs text-slate-500 block">Views</span>
                <span className="text-lg font-mono font-semibold tabular-nums text-slate-100">
                  {ch.views.toLocaleString()}
                </span>
              </div>
              <div>
                <span className="text-xs text-slate-500 block">Watch Mins</span>
                <span className="text-lg font-mono font-semibold tabular-nums text-slate-100">
                  {ch.watchMinutes.toFixed(1)}
                </span>
              </div>
              <div>
                <span className="text-xs text-slate-500 block">Retention</span>
                <span className="text-lg font-mono font-semibold tabular-nums text-slate-100">
                  {ch.avgRetentionPct.toFixed(1)}%
                </span>
              </div>
            </div>

            <div className="flex items-center justify-between text-xs text-slate-400 font-mono tabular-nums pt-2 border-t border-slate-800">
              <span>Subs: {ch.totalSubscribers} ({ch.subscribersDelta >= 0 ? `+${ch.subscribersDelta}` : ch.subscribersDelta})</span>
              <span>Likes: {ch.likes} · Low-traffic: {ch.zeroTrafficVideos}</span>
            </div>
          </div>
        ))}
      </section>

      {/* Time-Series Comparison Chart */}
      <section className="bg-slate-900 border border-slate-800 rounded-lg p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h2 className="text-base font-semibold text-slate-100">Cross-Channel Trend</h2>
            <p className="text-xs text-slate-400 mt-0.5">
              Daily snapshots comparing Charlotte, James, and Milo
            </p>
          </div>

          <div className="flex items-center gap-3">
            <div className="flex items-center gap-1 p-1 bg-slate-950 border border-slate-800 rounded-md">
              {(
                [
                  { id: 'views', label: 'Views' },
                  { id: 'watchMinutes', label: 'Watch Time' },
                  { id: 'avgRetentionPct', label: 'Retention %' },
                ] as const
              ).map((m) => (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => setMetric(m.id)}
                  className={`px-3 py-1 text-xs font-medium rounded transition-colors cursor-pointer whitespace-nowrap ${
                    metric === m.id ? 'bg-slate-800 text-slate-100' : 'text-slate-400 hover:text-slate-100'
                  }`}
                >
                  {m.label}
                </button>
              ))}
            </div>
            <button
              type="button"
              onClick={onSyncAll}
              className="px-3 py-1.5 text-xs font-medium bg-slate-800 border border-slate-700 text-slate-200 rounded-md hover:bg-slate-700 cursor-pointer whitespace-nowrap"
            >
              Sync YouTube Analytics
            </button>
          </div>
        </div>

        <div className="overflow-x-auto">
          <svg
            viewBox={`0 0 ${chartW} ${chartH}`}
            className="w-full min-w-[540px] h-60"
            role="img"
            aria-label="Channel analytics trend chart"
          >
            {[0, 0.25, 0.5, 0.75, 1].map((frac) => {
              const y = padT + plotH * (1 - frac);
              const label = (maxChartVal * frac).toFixed(metric === 'views' ? 0 : 1);
              return (
                <g key={frac}>
                  <line x1={padL} y1={y} x2={chartW - padR} y2={y} stroke="#1E293B" strokeWidth="1" />
                  <text
                    x={padL - 8}
                    y={y + 4}
                    textAnchor="end"
                    className="fill-slate-500 text-[10px] font-mono"
                  >
                    {label}
                  </text>
                </g>
              );
            })}

            {dates.map((d, i) => {
              const x = padL + (dates.length > 1 ? (i / (dates.length - 1)) * plotW : plotW / 2);
              return (
                <text
                  key={d}
                  x={x}
                  y={chartH - 10}
                  textAnchor="middle"
                  className="fill-slate-500 text-[10px] font-mono"
                >
                  {d.slice(5)}
                </text>
              );
            })}

            {(['charlotte', 'james', 'milo'] as PersonaId[]).map((pid) => {
              const vals = seriesByPersona[pid];
              const pts = toPoints(vals);
              if (!pts) return null;
              return (
                <g key={pid}>
                  <polyline
                    fill="none"
                    stroke={PERSONA_COLORS[pid]}
                    strokeWidth="2.2"
                    strokeLinejoin="round"
                    strokeLinecap="round"
                    points={pts}
                  />
                  {vals.map((v, i) => {
                    const x = padL + (dates.length > 1 ? (i / (dates.length - 1)) * plotW : plotW / 2);
                    const y = padT + plotH - (v / maxChartVal) * plotH;
                    return (
                      <circle key={`${pid}-${dates[i]}`} cx={x} cy={y} r="3.2" fill={PERSONA_COLORS[pid]}>
                        <title>{`${PERSONA_NAMES[pid]} (${dates[i]}): ${v}`}</title>
                      </circle>
                    );
                  })}
                </g>
              );
            })}
          </svg>
        </div>

        <div className="flex items-center gap-6 text-xs text-slate-400 pt-1">
          {(['charlotte', 'james', 'milo'] as PersonaId[]).map((pid) => (
            <div key={pid} className="flex items-center gap-2">
              <span
                className="w-3 h-0.5 inline-block"
                style={{ backgroundColor: PERSONA_COLORS[pid] }}
                aria-hidden="true"
              />
              <span>{PERSONA_NAMES[pid]}</span>
            </div>
          ))}
        </div>
      </section>

      {/* Per-Video Performance Table (Newest First + Truncated) */}
      <section className="bg-slate-900 border border-slate-800 rounded-lg overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-800 flex flex-wrap items-center justify-between gap-4">
          <h2 className="text-base font-semibold text-slate-100">Per-Video Performance</h2>
          <div className="flex items-center gap-3">
            <label className="text-xs text-slate-400 flex items-center gap-2">
              <span>Channel</span>
              <select
                value={filterPersona}
                onChange={(e) => {
                  setFilterPersona(e.target.value as PersonaId | 'all');
                  setVideoLimit(10);
                }}
                className="px-2.5 py-1.5 text-xs bg-slate-950 border border-slate-700 rounded-md text-slate-100"
              >
                <option value="all">All Channels</option>
                <option value="charlotte">Charlotte</option>
                <option value="james">James</option>
                <option value="milo">Milo</option>
              </select>
            </label>
            <label className="text-xs text-slate-400 flex items-center gap-2">
              <span>Sort</span>
              <select
                value={sortBy}
                onChange={(e) => setSortBy(e.target.value as 'createdAt' | 'views' | 'retentionPct')}
                className="px-2.5 py-1.5 text-xs bg-slate-950 border border-slate-700 rounded-md text-slate-100"
              >
                <option value="createdAt">Newest</option>
                <option value="views">Views</option>
                <option value="retentionPct">Retention %</option>
              </select>
            </label>
          </div>
        </div>

        <div className="overflow-x-auto max-h-[500px] overflow-y-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead className="sticky top-0 z-10">
              <tr className="border-b border-slate-800 bg-slate-950 text-slate-400 font-medium">
                <th className="py-3 px-4">Video</th>
                <th className="py-3 px-3">Channel</th>
                <th className="py-3 px-3">Status / Reviewer</th>
                <th className="py-3 px-3 text-right">Duration</th>
                <th className="py-3 px-3 text-right">Views</th>
                <th className="py-3 px-3 text-right">Watch Mins</th>
                <th className="py-3 px-3 text-right">Retention</th>
                <th className="py-3 px-3 text-right">Likes</th>
                <th className="py-3 px-4 text-right">Media</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800">
              {visibleVideos.length === 0 ? (
                <tr>
                  <td colSpan={9} className="py-6 px-4 text-slate-400 text-center">
                    No videos generated yet.
                  </td>
                </tr>
              ) : (
                visibleVideos.map((v) => (
                  <tr key={v.id} className="hover:bg-slate-800/40">
                    <td className="py-3 px-4">
                      <div className="font-medium text-slate-100">{v.title}</div>
                      <div className="text-slate-400 mt-0.5 truncate max-w-md">
                        {v.topic} {v.isReaction ? '· Sibling Reaction' : ''}
                      </div>
                    </td>
                    <td className="py-3 px-3 text-slate-300 whitespace-nowrap">{PERSONA_NAMES[v.personaId]}</td>
                    <td className="py-3 px-3 font-mono text-slate-400 whitespace-nowrap">
                      {v.status}
                      {v.approvedBy ? ` · ${v.approvedBy}` : ''}
                    </td>
                    <td className="py-3 px-3 text-right font-mono tabular-nums text-slate-300">
                      {v.durationSec.toFixed(0)}s
                    </td>
                    <td className="py-3 px-3 text-right font-mono tabular-nums text-slate-100 font-medium">
                      {v.views.toLocaleString()}
                    </td>
                    <td className="py-3 px-3 text-right font-mono tabular-nums text-slate-300">
                      {v.watchMinutes.toFixed(1)}
                    </td>
                    <td className="py-3 px-3 text-right font-mono tabular-nums text-slate-300">
                      {v.retentionPct.toFixed(1)}%
                    </td>
                    <td className="py-3 px-3 text-right font-mono tabular-nums text-slate-300">
                      {v.likes}
                    </td>
                    <td className="py-3 px-4 text-right whitespace-nowrap">
                      {v.filePath ? (
                        <button
                          type="button"
                          onClick={() => setPreviewVideoId(previewVideoId === v.id ? null : v.id)}
                          className="text-sky-400 underline hover:text-sky-300 cursor-pointer"
                        >
                          {previewVideoId === v.id ? 'Hide MP4' : 'Play MP4'}
                        </button>
                      ) : (
                        <span className="text-slate-500">Metadata only</span>
                      )}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>

        {filteredVideos.length > videoLimit && (
          <div className="px-6 py-3 border-t border-slate-800 bg-slate-950/60">
            <button
              type="button"
              onClick={() => setVideoLimit((n) => n + 10)}
              className="text-xs text-slate-300 hover:text-white cursor-pointer"
            >
              Show more ({filteredVideos.length - videoLimit} remaining)
            </button>
          </div>
        )}

        {previewVideoId && (
          <div className="p-4 border-t border-slate-800 bg-black">
            <video
              controls
              autoPlay
              className="w-full max-h-[360px] mx-auto"
              src={`/api/videos/${previewVideoId}/stream`}
            />
          </div>
        )}
      </section>
    </div>
  );
}
