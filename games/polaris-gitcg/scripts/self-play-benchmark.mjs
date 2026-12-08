#!/usr/bin/env node
/**
 * 1,000+ 局无头合法随机自博弈压测与全量卡牌运行时统计脚本：
 *  - 多进程分片并行（默认 6 进程并发执行 1,050 局）
 *  - 全部通过 GitcgMatchSession + 合法随机 Bot 推进至自然终局（绝不认输）
 *  - 汇总写入 docs/self-play-stats.json
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { getCatalog } from '../packages/server/src/cardCatalog.js';
import { generateSeededRandomValidDeck, runHeadlessSelfPlayMatch } from '../packages/server/src/testBot.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SCRIPT_PATH = fileURLToPath(import.meta.url);
const args = process.argv.slice(2);
const readArg = (name, def) => {
  const idx = args.indexOf(name);
  return idx !== -1 && args[idx + 1] ? args[idx + 1] : def;
};

const isWorker = args.includes('--worker');

if (isWorker) {
  const startIdx = Number(readArg('--start', '0'));
  const count = Number(readArg('--count', '175'));
  const shardOut = path.resolve(readArg('--out'));

  const catalog = getCatalog();
  let winner0 = 0;
  let winner1 = 0;
  let draws = 0;
  let timeouts = 0;
  let errors = 0;
  let totalRounds = 0;
  let totalSteps = 0;
  let totalReactions = 0;
  let totalSelectCard = 0;
  let totalForcedSwitches = 0;
  const durations = [];
  const sampleErrors = [];
  const fieldedCharIds = new Set();
  const deckIncludedActionIds = new Set();
  const playedActionIds = new Set();

  for (let offset = 0; offset < count; offset += 1) {
    const i = startIdx + offset;
    const deck0 = generateSeededRandomValidDeck(catalog, 100_000 + i * 2);
    const deck1 = generateSeededRandomValidDeck(catalog, 100_001 + i * 2);
    for (const c of deck0.characters) fieldedCharIds.add(c);
    for (const c of deck1.characters) fieldedCharIds.add(c);
    for (const a of deck0.cards) deckIncludedActionIds.add(a);
    for (const a of deck1.cards) deckIncludedActionIds.add(a);

    const res = await runHeadlessSelfPlayMatch({
      matchId: `sp-${i}`,
      decks: [deck0, deck1],
      seed: 500_000 + i,
      maxSteps: 900,
      catalog,
    });

    if (res.outcome === 'winner_0') winner0 += 1;
    else if (res.outcome === 'winner_1') winner1 += 1;
    else if (res.outcome === 'draw') draws += 1;
    else if (res.outcome === 'timeout') timeouts += 1;
    else {
      errors += 1;
      if (sampleErrors.length < 5) sampleErrors.push({ match: i, error: res.errorMessage });
    }

    totalRounds += res.rounds;
    totalSteps += res.steps;
    totalReactions += res.reactionsCount;
    totalSelectCard += res.selectCardCount;
    totalForcedSwitches += res.forcedSwitchCount;
    durations.push(res.durationMs);
    for (const pid of res.playedCardDefIds) playedActionIds.add(pid);

    if ((offset + 1) % 50 === 0) {
      console.log(`[self-play shard start=${startIdx}] ${offset + 1}/${count} done (wins=${winner0 + winner1}, draws=${draws}, errors=${errors})`);
    }
  }

  fs.writeFileSync(
    shardOut,
    JSON.stringify({
      count,
      winner0,
      winner1,
      draws,
      timeouts,
      errors,
      totalRounds,
      totalSteps,
      totalReactions,
      totalSelectCard,
      totalForcedSwitches,
      durations,
      sampleErrors,
      fieldedCharIds: [...fieldedCharIds],
      deckIncludedActionIds: [...deckIncludedActionIds],
      playedActionIds: [...playedActionIds],
    }),
  );
} else {
  const totalGames = Number(readArg('--games', '1050'));
  const workers = Math.max(1, Math.min(8, Number(readArg('--workers', String(Math.min(6, os.cpus().length || 4))))));
  const outPath = path.resolve(readArg('--out', path.join(ROOT, 'docs/self-play-stats.json')));
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gitcg-selfplay-'));
  const tsxBin = path.join(ROOT, 'node_modules/.bin/tsx');

  const startMs = performance.now();
  const baseCount = Math.floor(totalGames / workers);
  let remainder = totalGames % workers;
  let cursor = 0;

  try {
    const jobs = [];
    for (let w = 0; w < workers; w += 1) {
      const count = baseCount + (remainder > 0 ? 1 : 0);
      if (remainder > 0) remainder -= 1;
      const startIdx = cursor;
      cursor += count;
      const shardFile = path.join(tmpDir, `shard-${w}.json`);
      jobs.push(
        new Promise((resolve, reject) => {
          const child = spawn(
            tsxBin,
            [SCRIPT_PATH, '--worker', '--start', String(startIdx), '--count', String(count), '--out', shardFile],
            { cwd: ROOT, stdio: ['ignore', 'inherit', 'inherit'] },
          );
          child.on('exit', (code) => {
            if (code !== 0) reject(new Error(`Worker ${w} exited with ${code}`));
            else resolve(JSON.parse(fs.readFileSync(shardFile, 'utf8')));
          });
          child.on('error', reject);
        }),
      );
    }

    const shards = await Promise.all(jobs);
    const catalog = getCatalog();
    const pub = catalog.toPublicCatalog();

    let winner0 = 0;
    let winner1 = 0;
    let draws = 0;
    let timeouts = 0;
    let errors = 0;
    let totalRounds = 0;
    let totalSteps = 0;
    let totalReactions = 0;
    let totalSelectCard = 0;
    let totalForcedSwitches = 0;
    const durations = [];
    const sampleErrors = [];
    const fieldedCharIds = new Set();
    const deckIncludedActionIds = new Set();
    const playedActionIds = new Set();

    for (const sh of shards) {
      winner0 += sh.winner0;
      winner1 += sh.winner1;
      draws += sh.draws;
      timeouts += sh.timeouts;
      errors += sh.errors;
      totalRounds += sh.totalRounds;
      totalSteps += sh.totalSteps;
      totalReactions += sh.totalReactions;
      totalSelectCard += sh.totalSelectCard;
      totalForcedSwitches += sh.totalForcedSwitches;
      durations.push(...sh.durations);
      sampleErrors.push(...sh.sampleErrors);
      for (const id of sh.fieldedCharIds) fieldedCharIds.add(id);
      for (const id of sh.deckIncludedActionIds) deckIncludedActionIds.add(id);
      for (const id of sh.playedActionIds) playedActionIds.add(id);
    }

    durations.sort((a, b) => a - b);
    const elapsedMs = Number((performance.now() - startMs).toFixed(1));
    const summary = {
      generatedAt: new Date().toISOString(),
      gameVersion: 'v7.1.0',
      workers,
      totalGames,
      winner0,
      winner1,
      decidedGames: winner0 + winner1,
      draws,
      timeouts,
      errors,
      sampleErrors: sampleErrors.slice(0, 10),
      totalElapsedMs: elapsedMs,
      gamesPerSec: Number(((totalGames / elapsedMs) * 1000).toFixed(2)),
      avgRounds: Number((totalRounds / totalGames).toFixed(2)),
      avgSteps: Number((totalSteps / totalGames).toFixed(2)),
      avgDurationMs: Number((durations.reduce((a, b) => a + b, 0) / durations.length).toFixed(2)),
      p95DurationMs: durations[Math.floor(durations.length * 0.95)] ?? 0,
      totalReactionsTriggered: totalReactions,
      totalSelectCardPrompts: totalSelectCard,
      totalForcedSwitches,
      standardPoolCoverage: {
        standardCharsTotal: pub.characters.length,
        fieldedCharsDistinct: fieldedCharIds.size,
        standardActionCardsTotal: pub.actionCards.length,
        deckIncludedActionDistinct: deckIncludedActionIds.size,
        runtimePlayedActionDistinct: playedActionIds.size,
      },
    };

    fs.mkdirSync(path.dirname(outPath), { recursive: true });
    fs.writeFileSync(outPath, `${JSON.stringify(summary, null, 2)}\n`, 'utf8');
    console.log('[self-play] final summary:', JSON.stringify(summary, null, 2));
    if (errors > 0 || timeouts > 0) process.exitCode = 1;
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}
