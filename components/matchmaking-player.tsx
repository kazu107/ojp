"use client";

import { useEffect, useMemo, useState } from "react";
import { MATCHMAKING_MAX_RATING, MATCHMAKING_MAX_WAIT, MATCHMAKING_TURNS, publicMatchmakingSchedule,
  MATCHMAKING_MODE, TEAM_MATCHMAKING_MODE, TEAM_MATCHMAKING_ROLES, teamMatchmakingRoleLabels,
  runMatchmakingBaseline, type MatchmakingMode, type MatchmakingPlayer, type MatchmakingReplay } from "@/lib/matchmaking-game";
import { useI18n } from "./i18n-provider";

function framePlayers(replay: MatchmakingReplay, turn: number) {
  const waiting = new Map<number, MatchmakingPlayer>();
  const index = Math.min(turn, replay.frames.length - 1);
  for (let i = 0; i <= index; i++) {
    const frame = replay.frames[i];
    for (const item of frame.arrivals) waiting.set(item.id, { ...item, arrival: frame.turn });
    if (i === index) return { waiting, frame };
    for (const id of frame.expired) waiting.delete(id);
    for (const pair of frame.pairs) for (const id of pair) waiting.delete(id);
    for (const match of frame.teamMatches ?? []) for (const id of match.teams.flat()) waiting.delete(id);
  }
  return null;
}

function MatchmakingPlot({ title, replay, turn, team }: { title: string; replay: MatchmakingReplay; turn: number; team: boolean }) {
  const { t, locale } = useI18n();
  const display = framePlayers(replay, turn);
  const m = replay.metrics;
  if (!display) return null;
  const { waiting, frame } = display;
  const players = [...waiting.values()];
  const removed = new Set(frame.expired);
  const teamMatches = frame.teamMatches ?? [];
  const connections = team ? teamMatches.flatMap(match => match.teams[0].map((id, i) => [id, match.teams[1][i]] as const))
    : frame.pairs;
  const matched = new Set(connections.flat());
  const secondTeam = new Set(teamMatches.flatMap(match => match.teams[1]));
  const playerLabel = (p: MatchmakingPlayer) => [`#${p.id}`, p.role ? t(teamMatchmakingRoleLabels[p.role]) : "",
    p.rating, frame.turn - p.arrival].filter(item => item !== "").join(" / ");
  const x = (rating: number) => 52 + rating / MATCHMAKING_MAX_RATING * 478;
  const y = (age: number) => 218 - age / MATCHMAKING_MAX_WAIT * 190;
  const yAt = (player: MatchmakingPlayer) => y(frame.turn - player.arrival);
  const score = new Intl.NumberFormat(locale, { maximumFractionDigits: 2 }).format(m.cost / Math.max(1, m.players));
  return <section className="panel stack matchmaking-run">
    <div className="button-row"><h4 className="panel-title">{title}</h4>
      {replay.complete ? <span className="badge badge-blue">{t("Cost per player")}: {score}</span> : null}</div>
    <svg className="matchmaking-plot" viewBox="0 0 552 255" role="img" aria-label={t("Rating and waiting time plot")}>
      {[0, 5, 10, 15, 20].map(age => <g key={age}>
        <path className="matchmaking-axis" d={`M52 ${y(age)}h478`} />
        <text x="41" y={y(age) + 4} textAnchor="end">{age}</text>
      </g>)}
      {[0, 600, 1200, 1800, 2400, 3000].map(rating => <g key={rating}>
        <path className="matchmaking-axis" d={`M${x(rating)} 28v190`} />
        <text x={x(rating)} y="240" textAnchor="middle">{rating}</text>
      </g>)}
      {connections.map(([a, b]) => {
        const first = waiting.get(a), second = waiting.get(b);
        return first && second ? <line key={a} className="matchmaking-pair" x1={x(first.rating)} y1={yAt(first)}
          x2={x(second.rating)} y2={yAt(second)} /> : null;
      })}
      {players.map(p => removed.has(p.id) ? <g key={p.id} className="matchmaking-expired">
        <title>{playerLabel(p)}</title>
        <path d={`M${x(p.rating) - 4} ${yAt(p) - 4}l8 8m-8 0l8 -8`} />
      </g> : <circle key={p.id} className={secondTeam.has(p.id) ? "matchmaking-team-b" :
        matched.has(p.id) ? "matchmaking-matched" : "matchmaking-waiting"}
        cx={x(p.rating)} cy={yAt(p)} r={matched.has(p.id) ? 5 : 3.5}>
        <title>{playerLabel(p)}</title>
      </circle>)}
    </svg>
    <p className="text-soft">{t("Horizontal: rating. Vertical: waiting turns.")}</p>
    <dl className="matchmaking-metrics">
      <div><dt>{t("Queue after matching")}</dt><dd>{frame.queueSize - matched.size}</dd></div>
      <div><dt>{t(team ? "Team matches this turn" : "Pairs this turn")}</dt><dd>{team ? teamMatches.length : frame.pairs.length}</dd></div>
      <div><dt>{t("Departures this turn")}</dt><dd>{frame.expired.length}</dd></div>
      <div><dt>{t("Cost through this turn")}</dt><dd>{frame.cost}</dd></div>
    </dl>
    {team ? <div className="stack">
      <div className="button-row">{TEAM_MATCHMAKING_ROLES.map(role => <span className="badge badge-blue" key={role}>
        {t(teamMatchmakingRoleLabels[role])}: {players.filter(p => p.role === role && !matched.has(p.id) && !removed.has(p.id)).length}
      </span>)}</div>
      {teamMatches.map((match, i) => <article key={i} className="matchmaking-team-card">
        <span className="text-soft">{t("Team rating difference")}: {match.ratingDifference}</span>
        <div className="matchmaking-team-rosters">
          {match.teams.map((roster, side) => {
            const total = roster.reduce((sum, id) => sum + (waiting.get(id)?.rating ?? 0), 0);
            return <div key={side}>
              <strong className={side === 0 ? "matchmaking-roster-a" : "matchmaking-roster-b"}>
                {t(side === 0 ? "Team A" : "Team B")} · {total}
              </strong>
              <ul>{roster.map(id => {
                const player = waiting.get(id);
                return player ? <li key={id}>{playerLabel(player)}</li> : null;
              })}</ul>
            </div>;
          })}
        </div>
      </article>)}
    </div> : null}
    {replay.complete ? <dl className="matchmaking-metrics text-soft">
      <div><dt>{t("Matched players")}</dt><dd>{m.matched}/{m.players}</dd></div>
      <div><dt>{t("Rating-gap cost")}</dt><dd>{m.ratingGap}</dd></div>
      <div><dt>{t("Matched waiting turns")}</dt><dd>{m.wait}</dd></div>
      <div><dt>{t("Departed players")}</dt><dd>{m.left}</dd></div>
    </dl> : replay.message ? <p role="alert">{t(replay.message)}</p> : null}
  </section>;
}

export function MatchmakingComparison({ preset, replay, mode = MATCHMAKING_MODE }: {
  preset: string; replay?: MatchmakingReplay; mode?: MatchmakingMode;
}) {
  const { t } = useI18n();
  const [turn, setTurn] = useState(0);
  const [playing, setPlaying] = useState(false);
  const baseline = useMemo(() => runMatchmakingBaseline(publicMatchmakingSchedule(preset, mode), mode), [preset, mode]);
  const team = mode === TEAM_MATCHMAKING_MODE;
  const lastTurn = MATCHMAKING_TURNS - 1;
  useEffect(() => {
    if (!playing || turn >= lastTurn) return;
    const timer = setTimeout(() => setTurn(value => Math.min(lastTurn, value + 1)), 115);
    return () => clearTimeout(timer);
  }, [lastTurn, playing, turn]);
  const isPlaying = playing && turn < lastTurn;
  return <div className="stack">
    <div className="button-row">
      <button className="button button-secondary" type="button" onClick={() => {
        if (turn >= lastTurn) setTurn(0);
        setPlaying(!isPlaying);
      }}>{t(isPlaying ? "Pause replay" : "Play replay")}</button>
      <label className="field matchmaking-scrubber">
        {t("Turn")} {turn} / {lastTurn}
        <input type="range" min={0} max={lastTurn} value={turn} onChange={e => {
          setPlaying(false);
          setTurn(Number(e.target.value));
        }} />
      </label>
    </div>
    <div className={replay ? "matchmaking-comparison" : undefined}>
      <MatchmakingPlot title={t("Baseline matcher")} replay={baseline} turn={turn} team={team} />
      {replay ? <MatchmakingPlot title={t("Your matcher")} replay={replay} turn={turn} team={team} /> : null}
    </div>
  </div>;
}
